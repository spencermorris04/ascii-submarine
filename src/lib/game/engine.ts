import { parseDialogue } from "./dialogue";
import { CORE_GAME_MECHANICS, createGameEngine } from "./engine-runtime";
import type { GameEnginePlugin } from "./engine-runtime";
import { defaultUnlockRecord, mergeUnlockRecord } from "./storage";
import type {
  AudioCue,
  Contact,
  ContactBehavior,
  ContactType,
  ConversationState,
  DepthBand,
  DepthCharge,
  DirectionalAlert,
  EnemySpec,
  EndingType,
  IncomingTorpedo,
  EnemyAiState,
  GameAction,
  GameState,
  HudSnapshot,
  Knuckle,
  Loadout,
  LoadoutMods,
  LockAxis,
  LockStage,
  LockSolution,
  MissionPhase,
  MonsterStage,
  NoiseCloud,
  ObstacleSpec,
  Sonobuoy,
  StationId,
  TerminalEntry,
  ThermalVent,
  HuntState,
  UnlockRecord,
  ZoneTemplate,
  ContactSpawnRole,
} from "./types";
import { DEFAULT_BEHAVIOR_PROFILE } from "./types";
import {
  createCrewRoster,
  updateCrewTick,
  applyCrewDamage,
  deriveCrewStress,
  reassignCrew,
  computeStationEfficiency,
  DEFAULT_STATION_EFFICIENCY,
  issueStationOrder,
  refreshCrewRoster,
} from "./crew";
import {
  checkCrewEvents,
  resolveDilemma,
  startCrewConversation,
  respondToCrewConversation,
  resolveDilemmaViaComms,
} from "./crew-events";
import {
  moveWithCollision,
  findPassablePoint,
  terrainSDF,
  TERRAIN_LANDMARKS,
  isInThermalVent,
  isBlockedByCollapse,
  createThermalVents,
  createCollapseWalls,
  LEVIATHAN_ROUTES,
} from "./terrain";
import {
  advanceTutorialProgress,
  getCurrentStep,
  getLiveCommandFeedback,
  isActionAllowed,
  maybeRetryTutorialStep,
  recordTutorialTransition,
  skipCurrentTutorialStep,
} from "./tutorial-steps";
import { getOrpheusLine } from "./tutorial-voice";
import {
  generateShipAmbient,
  getAmbientFlag,
  transformOrpheusResponse,
  generateEventReaction,
  generateBehaviorCommentary,
  CONVERSATION_CHAINS,
} from "./narrative";
import { checkTutorialHints } from "./tutorial";
import { checkAndFireScenarioBeats } from "./scenario-executor";
import type { ScenarioContext } from "./scenario-executor";
import type { IncidentEvent } from "./types";

const TICK_BATTERY_DRAIN = {
  silent: 0.02,
  standard: 0.045,
  flank: 0.08,
};

const TICK_SPEED = {
  silent: 1.05,
  standard: 1.85,
  flank: 2.7,
};

const DEPTH_ORDER: DepthBand[] = ["surface", "periscope", "deep", "abyss"];

const WORLD_LIMIT = 500;
const PING_RANGE = 88;
const PERISCOPE_RANGE = 92; // still used for periscope-depth lock targeting
export const TORPEDO_RANGE = 72;
const EXTRACTION_RADIUS = 20;

// ─── 3-D depth mapping (metres below sea surface) ─────────────────────────────
const DEPTH_METRES: Record<DepthBand, number> = {
  surface: 0,
  periscope: -12,
  deep: -80,
  abyss: -250,
};

// ─── Depth-dependent sonar range multipliers ──────────────────────────────────
// Surface is noisy (waves, biologics), deep is optimal, abyss has pressure distortion
const DEPTH_PING_MULT: Record<DepthBand, number> = {
  surface: 0.55,
  periscope: 0.78,
  deep: 1.0,
  abyss: 0.82,
};

// ─── Thermocline ──────────────────────────────────────────────────────────────
// The boundary between periscope and deep layers degrades sonar propagation.
// Contacts across the thermocline (periscope↔deep, periscope↔abyss) get reduced
// reveal ticks and detection confidence is harder to build.
const THERMOCLINE_BOUNDARY = 1; // between depthIndex 1 (periscope) and 2 (deep)

function crossesThermocline(d1: DepthBand, d2: DepthBand): boolean {
  const i1 = depthIndex(d1);
  const i2 = depthIndex(d2);
  // Crosses if one is at/above periscope and the other is at/below deep
  return (i1 <= THERMOCLINE_BOUNDARY && i2 > THERMOCLINE_BOUNDARY) ||
         (i2 <= THERMOCLINE_BOUNDARY && i1 > THERMOCLINE_BOUNDARY);
}

// ─── Crush depth ──────────────────────────────────────────────────────────────
const CRUSH_DEPTH_TICK_DAMAGE = 0.15; // hull damage per tick at abyss
const CRUSH_DEPTH_LOW_HULL_THRESHOLD = 40; // increased damage below this hull %
const CRUSH_DEPTH_LOW_HULL_DAMAGE = 0.35;


export function createRng(seed: number) {
  let value = seed >>> 0;

  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function emptyLockSolution(targetId: string | null = null): LockSolution {
  return {
    targetId,
    bearing: 0,
    range: 0,
    depth: 0,
    signature: 0,
    weakestAxis: null,
  };
}

function emptyHuntState(): HuntState {
  return {
    stage: "cold",
    pressure: 0,
    focusX: null,
    focusY: null,
    radius: 70,
    bearing: null,
    sourceIds: [],
  };
}

function wrapAngle(angle: number) {
  return (angle + 360) % 360;
}

function computeLockProgress(lock: LockSolution) {
  return clamp(
    (lock.bearing * 0.34) +
      (lock.range * 0.24) +
      (lock.depth * 0.18) +
      (lock.signature * 0.24),
    0,
    100,
  );
}

function getWeakestLockAxis(lock: LockSolution): LockAxis | null {
  const axes: Array<[LockAxis, number]> = [
    ["bearing", lock.bearing],
    ["range", lock.range],
    ["depth", lock.depth],
    ["signature", lock.signature],
  ];
  axes.sort((left, right) => left[1] - right[1]);
  return axes[0]?.[0] ?? null;
}

function getFireControlThreshold(state: GameState) {
  return state.loadoutMods.torpedoType === "guided" ? 74 : 88;
}

function getLockSignatureTarget(state: GameState, target: Contact, snapshot: HudSnapshot) {
  if (!snapshot.visible) {
    return 0;
  }

  const offBow = Math.abs(snapshot.relativeBearing);
  const depthDelta = Math.abs(depthIndex(state.player.depth) - depthIndex(target.depth));
  const sustainedReveal = Math.max(target.revealedTicks, state.targetId === target.id ? 3 : 0);
  const rangeClarity =
    snapshot.distance <= TORPEDO_RANGE * 0.6 ? 18 :
    snapshot.distance <= TORPEDO_RANGE ? 12 :
    snapshot.distance <= TORPEDO_RANGE * 1.15 ? 4 :
    -12;
  const aspectClarity =
    offBow <= 10 ? 10 :
    offBow <= 24 ? 6 :
    offBow <= 40 ? 2 :
    -6;
  const depthClarity =
    depthDelta === 0 ? 6 :
    depthDelta === 1 ? 2 :
    -10;
  const pingClarity = state.recentPing > 0 ? 18 : 0;
  const periscopeClarity = target.seenByPeriscope ? 20 : 0;
  const sonarClarity = (state.stationEfficiency.sonar - 1) * 20;

  return clamp(
    30 +
      sustainedReveal * 4 +
      rangeClarity +
      aspectClarity +
      depthClarity +
      pingClarity +
      periscopeClarity +
      sonarClarity,
    20,
    100,
  );
}

function updateStoredLockProgress(state: GameState) {
  state.lockSolution.weakestAxis = getWeakestLockAxis(state.lockSolution);
  state.lockProgress = computeLockProgress(state.lockSolution);
}

function resetLock(state: GameState) {
  state.targetId = null;
  state.lockSolution = emptyLockSolution();
  state.lockProgress = 0;
  state.sessionFlags["lock-ready-announced"] = false;
  state.sessionFlags["guided-ready-announced"] = false;
}

export function depthIndex(depth: DepthBand) {
  return DEPTH_ORDER.indexOf(depth);
}

export function distanceTo(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function bearingFrom(a: { x: number; y: number }, b: { x: number; y: number }) {
  return wrapAngle((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
}

export function relativeBearing(playerHeading: number, bearing: number) {
  return ((bearing - playerHeading + 540) % 360) - 180;
}

export { PING_RANGE };

export function makeEntry(
  tick: number,
  speaker: TerminalEntry["speaker"],
  tone: TerminalEntry["tone"],
  text: string,
): TerminalEntry {
  return {
    id: `${tick}-${speaker}-${Math.random().toString(36).slice(2, 7)}`,
    speaker,
    tone,
    text,
    tick,
  };
}

export function pushEntry(
  state: GameState,
  speaker: TerminalEntry["speaker"],
  tone: TerminalEntry["tone"],
  text: string,
) {
  state.transcript = [...state.transcript, makeEntry(state.tick, speaker, tone, text)].slice(-36);
  if (speaker !== "captain") {
    setCue(state, tone === "alert" ? "damage" : "terminal");
  }
}

export function setCue(state: GameState, cue: AudioCue) {
  state.lastCue = cue;
  state.lastCueNonce += 1;
}

const MAX_INCIDENTS = 24;

export function recordIncident(
  state: GameState,
  category: IncidentEvent["category"],
  source: string,
  description: string,
  delta?: number,
) {
  state.incidents = [
    ...state.incidents,
    { tick: state.tick, category, source, description, delta },
  ].slice(-MAX_INCIDENTS);
}

/** Context object passed to scenario executor (avoids circular imports) */
export const scenarioContext: ScenarioContext = {
  pushEntry,
  setCue: (s, cue) => setCue(s, cue as AudioCue),
  placeContact: (rng, contacts, id, type, label, depth, behavior, speed, hp, rMin, rMax, anchor) =>
    placeContact(
      rng, contacts, id,
      type as ContactType, label, depth as DepthBand,
      behavior as ContactBehavior, speed, hp, rMin, rMax, anchor,
    ),
  createRng,
};

function addLoreUnlock(state: GameState, lore: string) {
  if (!state.unlockRecord.lore.includes(lore)) {
    state.unlockRecord.lore = [...state.unlockRecord.lore, lore];
  }
}

function addEndingUnlock(state: GameState, ending: string) {
  if (!state.unlockRecord.endings.includes(ending)) {
    state.unlockRecord.endings = [...state.unlockRecord.endings, ending];
  }
}

function randomBetween(rng: () => number, min: number, max: number) {
  return min + (max - min) * rng();
}

function nearestContactDistance(
  x: number,
  y: number,
  contacts: Contact[],
) {
  if (contacts.length === 0) {
    return Number.POSITIVE_INFINITY;
  }

  let nearest = Number.POSITIVE_INFINITY;
  for (const contact of contacts) {
    const dist = Math.hypot(x - contact.x, y - contact.y);
    if (dist < nearest) {
      nearest = dist;
    }
  }

  return nearest;
}

function createContactRecord(
  rng: () => number,
  id: string,
  type: ContactType,
  label: string,
  depth: DepthBand,
  behavior: ContactBehavior,
  speed: number,
  hp: number,
  position: { x: number; y: number },
  anchor: { x: number; y: number },
  spawnGroupId: string | null,
  spawnRole: ContactSpawnRole,
  patrolRadius: number,
  heading?: number,
) {
  return {
    id,
    type,
    label,
    x: position.x,
    y: position.y,
    heading: heading ?? randomBetween(rng, 0, 360),
    speed,
    depth,
    alive: true,
    hp,
    behavior,
    revealedTicks: 0,
    seenByPeriscope: false,
    aiState: "search" as EnemyAiState,
    alertLevel: 0,
    lastKnownPlayerX: null,
    lastKnownPlayerY: null,
    firingCooldown: 0,
    detectionConfidence: 0,
    monsterStage: "dormant" as MonsterStage,
    detectionTimer: 0,
    ambushRevealed: false,
    noiseDecoyCount: type === "noisemaker-sub" ? 3 : 0,
    patrolRoute: null,
    patrolRouteIndex: 0,
    helicopterCooldown: type === "hunter-killer" ? 15 : 0,
    towedArrayAngle: 0,
    spawnGroupId,
    spawnRole,
    anchorX: anchor.x,
    anchorY: anchor.y,
    patrolRadius,
  } satisfies Contact;
}

export function placeContact(
  rng: () => number,
  existingContacts: Contact[],
  id: string,
  type: ContactType,
  label: string,
  depth: DepthBand,
  behavior: ContactBehavior,
  speed: number,
  hp: number,
  radiusMin = 45,
  radiusMax = 145,
  anchor = { x: 0, y: 0 },
  spawnGroupId: string | null = null,
  spawnRole: ContactSpawnRole = "hazard",
  patrolRadius = 0,
  heading?: number,
) {
  const minSeparation = 8;
  const maxAttempts = 32;
  let bestPoint = findPassablePoint(rng, anchor.x, anchor.y, radiusMin, radiusMax, 80, depth);
  let bestNearest = bestPoint
    ? nearestContactDistance(bestPoint.x, bestPoint.y, existingContacts)
    : -1;

  for (let i = 0; i < maxAttempts; i += 1) {
    const candidate = findPassablePoint(rng, anchor.x, anchor.y, radiusMin, radiusMax, 1, depth);
    if (!candidate) {
      continue;
    }

    const nearest = nearestContactDistance(candidate.x, candidate.y, existingContacts);
    if (nearest >= minSeparation) {
      bestPoint = candidate;
      break;
    }

    if (nearest > bestNearest) {
      bestPoint = candidate;
      bestNearest = nearest;
    }
  }

  const pos = bestPoint ?? anchor;
  return createContactRecord(
    rng,
    id,
    type,
    label,
    depth,
    behavior,
    speed,
    hp,
    pos,
    anchor,
    spawnGroupId,
    spawnRole,
    patrolRadius,
    heading,
  );
}

function createContactsFromSpecs(
  rng: () => number,
  enemies: EnemySpec[],
  obstacles: ObstacleSpec[],
  monsterPresence: string,
): Contact[] {
  const contacts: Contact[] = [];
  const laneBearings = [26, 74, 122, 164, 214, 256, 302, 338];
  let laneIndex = Math.floor(rng() * laneBearings.length);
  let subIdx = 0;
  let boatIdx = 0;
  let otherIdx = 0;

  const withIds = enemies.map((spec) => {
    let id: string;
    if (spec.type === "submarine") {
      subIdx += 1;
      id = `sub-${subIdx}`;
    } else if (spec.type === "boat") {
      boatIdx += 1;
      id = `boat-${boatIdx}`;
    } else {
      otherIdx += 1;
      id = `enemy-${otherIdx}`;
    }
    return { ...spec, id };
  });

  const nextLane = () => {
    const base = laneBearings[laneIndex % laneBearings.length];
    laneIndex += 1;
    return wrapAngle(base + randomBetween(rng, -12, 12));
  };

  const pickGroupAnchor = (depth: DepthBand, minRadius: number, maxRadius: number) => {
    const anchor = placeContact(
      rng,
      contacts,
      `anchor-${contacts.length + 1}`,
      "obstacle",
      "anchor",
      depth,
      "drift",
      0,
      99,
      minRadius,
      maxRadius,
      { x: 0, y: 0 },
      null,
      "hazard",
      0,
      nextLane(),
    );
    return { x: anchor.x, y: anchor.y };
  };

  const makeGroup = (
    members: typeof withIds,
    depth: DepthBand,
    groupId: string,
    patrolRadius: number,
  ) => {
    if (members.length === 0) {
      return;
    }

    const minRadius = Math.min(...members.map((member) => member.spawnMin));
    const maxRadius = Math.max(...members.map((member) => member.spawnMax));
    const anchor = pickGroupAnchor(depth, minRadius, maxRadius);
    const anchorBearing = bearingFrom(anchor, { x: 0, y: 0 });

    members.forEach((member, index) => {
      const spawnRole: ContactSpawnRole =
        index === 0
          ? member.type === "boat"
            ? "picket"
            : "lead"
          : member.type === "boat"
            ? "escort"
            : index === members.length - 1
              ? "screen"
              : "escort";
      const localMin = index === 0 ? 0 : Math.max(6, patrolRadius * 0.3);
      const localMax = Math.max(localMin + 2, patrolRadius);
      const heading =
        member.behavior === "surface-run"
          ? wrapAngle(anchorBearing + 90 + randomBetween(rng, -14, 14))
          : wrapAngle(anchorBearing + randomBetween(rng, -24, 24));

      contacts.push(
        placeContact(
          rng,
          contacts,
          member.id,
          member.type,
          member.label,
          member.depth,
          member.behavior,
          member.speed,
          member.hp,
          localMin,
          localMax,
          anchor,
          groupId,
          spawnRole,
          patrolRadius,
          heading,
        ),
      );
    });
  };

  const surfaceCombatants = withIds.filter((spec) => spec.type === "destroyer" || spec.type === "frigate" || spec.type === "hunter-killer");
  const boats = withIds.filter((spec) => spec.type === "boat");
  const deepPack = withIds.filter((spec) => spec.depth === "deep" && (spec.type === "submarine" || spec.type === "ambush-sub" || spec.type === "noisemaker-sub"));
  const abyssPack = withIds.filter((spec) => spec.depth === "abyss" && (spec.type === "submarine" || spec.type === "ambush-sub" || spec.type === "noisemaker-sub"));
  const anomalies = withIds.filter((spec) =>
    !surfaceCombatants.includes(spec) &&
    !boats.includes(spec) &&
    !deepPack.includes(spec) &&
    !abyssPack.includes(spec),
  );

  let groupCounter = 0;
  const nextGroupId = (prefix: string) => {
    groupCounter += 1;
    return `${prefix}-${groupCounter}`;
  };

  while (surfaceCombatants.length > 0 || boats.length > 0) {
    const lead = surfaceCombatants.shift() ?? boats.shift();
    if (!lead) {
      break;
    }
    const members = [lead];
    if (lead.type !== "boat" && boats.length > 0) {
      members.push(boats.shift()!);
      if (boats.length > 0 && rng() < 0.45) {
        members.push(boats.shift()!);
      }
    }
    makeGroup(members, "surface", nextGroupId("surface"), 14 + members.length * 3);
  }

  const makeWolfpack = (pack: typeof withIds, depth: DepthBand) => {
    while (pack.length > 0) {
      const size = pack.length >= 3 ? (rng() < 0.6 ? 2 : 3) : pack.length;
      const members = pack.splice(0, size);
      makeGroup(members, depth, nextGroupId("pack"), 12 + members.length * 4);
    }
  };

  makeWolfpack(deepPack, "deep");
  makeWolfpack(abyssPack, "abyss");

  for (const anomaly of anomalies) {
    const groupId = nextGroupId("solo");
    const anchor = pickGroupAnchor(anomaly.depth, anomaly.spawnMin, anomaly.spawnMax);
    const heading =
      anomaly.behavior === "surface-run"
        ? wrapAngle(bearingFrom(anchor, { x: 0, y: 0 }) + 90 + randomBetween(rng, -10, 10))
        : wrapAngle(bearingFrom(anchor, { x: 0, y: 0 }) + randomBetween(rng, -30, 30));
    const role: ContactSpawnRole =
      anomaly.type === "echo-hunter" || anomaly.type === "mimic" || anomaly.type === "the-choir" || anomaly.type === "leviathan"
        ? "anomaly"
        : "lurker";
    contacts.push(
      placeContact(
        rng,
        contacts,
        anomaly.id,
        anomaly.type,
        anomaly.label,
        anomaly.depth,
        anomaly.behavior,
        anomaly.speed,
        anomaly.hp,
        0,
        10,
        anchor,
        groupId,
        role,
        10,
        heading,
      ),
    );
  }

  // Monsters based on presence — speeds high enough to catch standard-speed player
  if (monsterPresence === "active" || monsterPresence === "aggressive") {
    contacts.push(
      placeContact(rng, contacts, "monster-1", "monster", "Unclassified Mass", "abyss", "stalk", 1.3, 99, 50, 130, { x: 0, y: 0 }, "monster-group", "anomaly", 24),
    );
    if (monsterPresence === "aggressive") {
      contacts.push(
        placeContact(rng, contacts, "monster-2", "monster", "Unclassified Mass", "deep", "stalk", 1.35, 99, 40, 100, { x: 0, y: 0 }, "monster-group", "anomaly", 20),
      );
    }
  } else if (monsterPresence === "distant") {
    contacts.push(
      placeContact(rng, contacts, "monster-1", "monster", "Unclassified Mass", "abyss", "stalk", 1.2, 99, 80, 160, { x: 0, y: 0 }, "monster-group", "anomaly", 28),
    );
  }

  // Obstacles
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    contacts.push(
      placeContact(rng, contacts, `obstacle-${i + 1}`, "obstacle", obs.label, obs.depth, "drift", 0, 99, obs.spawnMin, obs.spawnMax, { x: 0, y: 0 }, null, "hazard", 0),
    );
  }

  return contacts;
}

function createContacts(seed: number) {
  const rng = createRng(seed);
  return createContactsFromSpecs(
    rng,
    [
      { type: "submarine", label: "Boreal Echo", depth: "deep", behavior: "patrol", speed: 1.1, hp: 2, spawnMin: 30, spawnMax: 90 },
      { type: "submarine", label: "Silt Choir", depth: "abyss", behavior: "patrol", speed: 0.95, hp: 2, spawnMin: 55, spawnMax: 120 },
      { type: "boat", label: "Patrol Boat Pale-3", depth: "surface", behavior: "surface-run", speed: 1.35, hp: 1, spawnMin: 40, spawnMax: 100 },
    ],
    [
      { label: "Jagged Reef", depth: "deep", spawnMin: 18, spawnMax: 70 },
      { label: "Wreck Column", depth: "deep", spawnMin: 22, spawnMax: 80 },
      { label: "Basalt Needle", depth: "abyss", spawnMin: 25, spawnMax: 90 },
      { label: "Collapsed Hull", depth: "periscope", spawnMin: 20, spawnMax: 75 },
      { label: "Stone Shelf", depth: "deep", spawnMin: 30, spawnMax: 100 },
      { label: "Pressure Ridge", depth: "abyss", spawnMin: 15, spawnMax: 60 },
      { label: "Sunken Pylon", depth: "deep", spawnMin: 12, spawnMax: 50 },
    ],
    "active",
  );
}

function createTranscript(unlocks: UnlockRecord) {
  return [
    makeEntry(
      0,
      "system",
      "info",
      "Mission start. Sink two submarines and one patrol boat, then break for extraction.",
    ),
    makeEntry(
      0,
      "terminal",
      "mystery",
      unlocks.endings.length > 0
        ? "Welcome back, captain. The sea remembers your silhouette."
        : "Hull sealed. Lamps green. The dark outside is awake and pretending not to be.",
    ),
    makeEntry(
      0,
      "terminal",
      "info",
      "Use A and D to turn, 1 to 3 for speed, [ and ] for depth, SPACE to ping, L to lock, F to fire, Q for quiet running. Type help or topics for the expanded terminal.",
    ),
  ];
}

function createBaseInitialState(
  seed = Date.now(),
  unlocks: UnlockRecord = defaultUnlockRecord,
  zone?: ZoneTemplate,
  loadout?: Loadout,
): GameState {
  const mergedUnlocks = mergeUnlockRecord(unlocks);
  const rng = createRng(seed);

  // Contacts from zone template or defaults
  const contacts = zone
    ? createContactsFromSpecs(rng, zone.enemies, zone.obstacles, zone.monsterPresence)
    : createContacts(seed);

  // Objectives from zone template or defaults
  const requiredSubs = zone?.requiredKills.subs ?? 2;
  const requiredBoats = zone?.requiredKills.boats ?? 1;
  const extraction = zone?.extractionOffset ?? { x: TERRAIN_LANDMARKS.extractionBay.x, y: TERRAIN_LANDMARKS.extractionBay.y };
  const familyConfig = zone?.familyConfig;
  const family = familyConfig?.family ?? "patrol-hunt";

  // Apply loadout modifiers
  const torpedoes = loadout?.torpedoCapacity ?? 4;
  const baseNoise = loadout?.stealthCoating ? 16 : 22;
  const sonarMult = loadout ? [1.0, 1.15, 1.3][loadout.sonarRange - 1] : 1.0;
  const damageMult = loadout ? [1.0, 0.85, 0.7][loadout.hullPlating] : 1.0;
  const batteryMult = loadout ? [1.0, 0.85, 0.7][loadout.batteryCapacity] : 1.0;
  const torpedoType = loadout?.torpedoType ?? "standard";
  const mods: LoadoutMods = { sonarRangeMultiplier: sonarMult, damageMultiplier: damageMult, batteryDrainMultiplier: batteryMult, torpedoType };

  // Transcript from zone briefing or defaults
  const transcript = zone
    ? [
        makeEntry(0, "system", "info", zone.briefing[0]),
        ...zone.briefing.slice(1).map((line) => makeEntry(0, "terminal", "mystery", line)),
        makeEntry(0, "terminal", "info", "Use A and D to turn, 1 to 3 for speed, [ and ] for depth, SPACE to ping, L to lock, F to fire, Q for quiet running. Type help or topics for the expanded terminal."),
      ]
    : createTranscript(mergedUnlocks);

  return {
    seed,
    tick: 0,
    phase: "hunting",
    activeView: "radar",
    player: {
      x: 0,
      y: 0,
      heading: 322,
      speed: "standard",
      depth: "deep",
      hull: 100,
      battery: 100,
      noise: baseNoise,
      torpedoes,
      stress: 10,
      quietTicks: 0,
      bottomSitting: false,
      emergencyBlowTicks: 0,
      passiveSonar: false,
      barnacleCount: 0,
      flankTicks: 0,
      noisemakerTorpedoes: loadout?.noisemakerTorpedoes ?? 0,
    },
    contacts,
    depthCharges: [],
    incomingTorpedoes: [],
    torpedoTrails: [],
    objective: {
      requiredSubs,
      requiredBoats,
      subsDestroyed: 0,
      boatsDestroyed: 0,
      extraction,
      family,
      alertCeiling: familyConfig?.alertCeiling ?? 0,
      killAlertPenalty: familyConfig?.killAlertPenalty ?? 0,
      recoverySite: familyConfig?.recoverySite ?? null,
      recoveryHoldTicks: familyConfig?.recoveryHoldTicks ?? 0,
      recoveryProgress: 0,
      recoveryComplete: false,
      recoveryCorruptionPerTick: familyConfig?.recoveryCorruptionPerTick ?? 0,
      recoveryNarrative: familyConfig?.recoveryNarrative ?? [],
    },
    transcript,
    targetId: null,
    lockSolution: emptyLockSolution(),
    lockProgress: 0,
    pingCooldown: 0,
    pingFlash: 0,
    recentPing: 0,
    compromised: false,
    ending: null,
    unlockRecord: mergedUnlocks,
    responseMemory: {},
    sessionFlags: zone
      ? {
          [`zone:${zone.id}`]: true,
          ...(zone.monsterPresence === "none" ? { noMonsterSpawns: true } : {}),
        }
      : {},
    lastCue: null,
    lastCueNonce: 0,
    conversation: {
      recentTopic: null,
      recentEntity: null,
      lastRuleId: null,
      failureCooldown: 0,
    } satisfies ConversationState,
    extractionHeat: "clean",
    hunt: emptyHuntState(),
    networkAlertLevel: 0,
    loadoutMods: mods,
    decoyCount: loadout?.decoyCount ?? 0,
    depthTransitionTicks: 99,
    previousDepth: "deep",
    corruption: 0,
    behaviorProfile: { ...DEFAULT_BEHAVIOR_PROFILE },
    crewRoster: createCrewRoster([]),
    stationEfficiency: { ...DEFAULT_STATION_EFFICIENCY },
    lastMonsterEncounterTick: 0,
    monsterSpawnCounter: 0,
    thermalVents: createThermalVents(),
    collapseWalls: createCollapseWalls(),
    sonobuoys: [],
    knuckles: [],
    noiseClouds: [],
    directionalAlerts: [],
    highTensionTicks: 0,
    incidents: [],
  };
}

export function getContactSnapshot(state: GameState, contact: Contact): HudSnapshot {
  const distance = distanceTo(state.player, contact);
  const bearing = bearingFrom(state.player, contact);
  const relative = relativeBearing(state.player.heading, bearing);
  const depthDelta = Math.abs(depthIndex(state.player.depth) - depthIndex(contact.depth));
  const surfaceContact = contact.type === "boat" || contact.type === "destroyer" || contact.type === "frigate" || contact.type === "hunter-killer";
  const periscopeReady = state.player.depth === "periscope" && surfaceContact;
  const visibleByPeriscope =
    periscopeReady && distance <= PERISCOPE_RANGE && Math.abs(relative) <= 64 && contact.alive;
  // Depth affects effective radar display range
  const depthPingMult = DEPTH_PING_MULT[state.player.depth];
  const effectiveRadarRange = PING_RANGE * depthPingMult * state.loadoutMods.sonarRangeMultiplier * state.stationEfficiency.sonar;
  const visibleByRadar =
    state.activeView === "radar" &&
    contact.revealedTicks > 0 &&
    contact.alive &&
    distance <= effectiveRadarRange &&
    depthDelta <= 1;

  return {
    distance,
    bearing,
    relativeBearing: relative,
    visible: visibleByRadar || visibleByPeriscope,
    targetable:
      contact.alive &&
      contact.type !== "monster" &&
      contact.type !== "obstacle" &&
      contact.type !== "decoy" &&
      contact.type !== "leviathan" &&
      contact.type !== "barnacle-swarm" &&
      (visibleByRadar || visibleByPeriscope) &&
      distance <= TORPEDO_RANGE,
  };
}

export function getLockStage(state: GameState): LockStage {
  if (!state.targetId) return "none";
  const target = state.contacts.find((c) => c.id === state.targetId);
  if (!target || !target.alive) return "none";
  const snap = getContactSnapshot(state, target);
  const weakestAxisValue = state.lockSolution.weakestAxis
    ? state.lockSolution[state.lockSolution.weakestAxis]
    : 0;
  const fireThreshold = getFireControlThreshold(state);
  if (!snap.visible) return "painted";
  if (state.lockProgress < 38 || weakestAxisValue < 20) return "tracked";
  if (state.lockProgress < fireThreshold || weakestAxisValue < 40) return "locked";
  return "fire-ready";
}

function getNearestHazard(state: GameState) {
  const hazards = state.contacts
    .filter((contact) => contact.alive && (contact.type === "monster" || contact.type === "obstacle"))
    .map((contact) => ({
      contact,
      snapshot: getContactSnapshot(state, contact),
      depthDelta: Math.abs(depthIndex(state.player.depth) - depthIndex(contact.depth)),
    }))
    // Obstacles only collide at exact same depth; monsters can reach across one band
    .filter(({ contact, depthDelta }) =>
      contact.type === "monster" ? depthDelta <= 1 : depthDelta === 0,
    )
    .sort((left, right) => left.snapshot.distance - right.snapshot.distance);

  return hazards[0] ?? null;
}

function movePlayer(state: GameState) {
  // Bottom sitting prevents all movement
  if (state.player.bottomSitting) return;

  const velocity = TICK_SPEED[state.player.speed];
  const radians = (state.player.heading * Math.PI) / 180;

  const nx = state.player.x + Math.cos(radians) * velocity;
  const ny = state.player.y + Math.sin(radians) * velocity;

  // Check collapse wall blocking
  if (isBlockedByCollapse(nx, ny, state.player.depth, state.collapseWalls)) {
    if (state.tick % 10 === 0) {
      pushEntry(state, "terminal", "warning", "Collapsed tunnel ahead. Find another route.");
    }
    return;
  }

  const result = moveWithCollision(state.player.x, state.player.y, nx, ny, state.player.depth);
  state.player.x = result.x;
  state.player.y = result.y;

  // Wall scrape damage at flank speed
  if (result.hitWall && state.player.speed === "flank") {
    const dmg = 2 * state.loadoutMods.damageMultiplier;
    state.player.hull = Math.max(0, state.player.hull - dmg);
    if (state.tick % 12 === 0) {
      pushEntry(state, "system", "warning", "Hull scraping against cave wall!");
    }
    setCue(state, "hull-scrape");
  }
}

function spawnRoleBearingOffset(role: ContactSpawnRole) {
  switch (role) {
    case "lead":
      return 0;
    case "escort":
      return 26;
    case "screen":
      return -28;
    case "picket":
      return 54;
    case "lurker":
      return -54;
    case "anomaly":
      return 90;
    default:
      return 0;
  }
}

function steerTowardAnchor(contact: Contact) {
  const anchorDistance = Math.hypot(contact.x - contact.anchorX, contact.y - contact.anchorY);
  const anchorBearing = bearingFrom(contact, { x: contact.anchorX, y: contact.anchorY });

  if (anchorDistance > Math.max(10, contact.patrolRadius * 1.5)) {
    contact.heading = wrapAngle(contact.heading + relativeBearing(contact.heading, anchorBearing) * 0.16);
    return;
  }

  const orbitBearing = wrapAngle(anchorBearing + 90 + spawnRoleBearingOffset(contact.spawnRole) * 0.35);
  contact.heading = wrapAngle(contact.heading + relativeBearing(contact.heading, orbitBearing) * 0.1);
}

function updateResources(state: GameState) {
  // Reactor crew efficiency affects battery drain (higher efficiency = less drain)
  const reactorEff = state.stationEfficiency.reactor;
  const reactorDrainMult = reactorEff > 0 ? 1.0 / reactorEff : 1.4;
  const drainMult = state.loadoutMods.batteryDrainMultiplier * reactorDrainMult;
  const abyssDrain = state.player.depth === "abyss" ? 0.032 : state.player.depth === "deep" ? 0.005 : 0;
  state.player.battery = clamp(
    state.player.battery -
      (TICK_BATTERY_DRAIN[state.player.speed] * drainMult) -
      abyssDrain,
    0,
    100,
  );

  // Helm crew efficiency affects noise output (higher efficiency = less noise)
  const helmEff = state.stationEfficiency.helm;
  const helmNoiseMult = helmEff > 0 ? 1.0 / helmEff : 1.5;

  // Depth transition noise — decays over a few ticks
  const depthNoisePenalty = state.depthTransitionTicks < 6 ? 8 * (1 - state.depthTransitionTicks / 6) : 0;
  const targetNoise =
    (state.player.speed === "silent" ? 12 : state.player.speed === "standard" ? 28 : 55) * helmNoiseMult;
  const quietModifier = state.player.quietTicks > 0 ? -10 : 0;
  const pingModifier = state.recentPing > 0 ? 8 : 0;

  state.player.noise = clamp(state.player.noise + (targetNoise + quietModifier + pingModifier + depthNoisePenalty - state.player.noise) * 0.35, 0, 100);

  // Stress: blend environmental stress with crew-derived stress when crew exists
  const envStress =
    (state.player.depth === "abyss" ? 0.42 : state.player.depth === "deep" ? 0.12 : state.player.depth === "periscope" ? -0.1 : -0.18) +
    (state.player.speed === "flank" ? 0.12 : -0.04);
  if (state.crewRoster.members.length > 0) {
    const crewStress = deriveCrewStress(state.crewRoster);
    // Blend: drift toward crew-derived stress + environmental modifiers
    state.player.stress = clamp(
      state.player.stress + (crewStress - state.player.stress) * 0.02 + envStress,
      0,
      100,
    );
  } else {
    state.player.stress = clamp(state.player.stress + envStress, 0, 100);
  }

  // ── Crush depth hull damage at abyss ──
  if (state.player.depth === "abyss") {
    const crushDmg = state.player.hull < CRUSH_DEPTH_LOW_HULL_THRESHOLD
      ? CRUSH_DEPTH_LOW_HULL_DAMAGE
      : CRUSH_DEPTH_TICK_DAMAGE;
    state.player.hull = Math.max(0, state.player.hull - crushDmg * state.loadoutMods.damageMultiplier);
    // Periodic hull creaking warnings
    if (state.tick % 30 === 0 && !state.sessionFlags.crushWarning) {
      state.sessionFlags.crushWarning = true;
      pushEntry(state, "terminal", "warning", "Hull plates groaning. We are below safe operating depth.");
    }
    if (state.tick % 50 === 0 && state.player.hull < CRUSH_DEPTH_LOW_HULL_THRESHOLD) {
      pushEntry(state, "system", "alert", `Hull integrity ${Math.round(state.player.hull)}%. Crush depth is killing us. Rise NOW.`);
      setCue(state, "damage");
    }
  } else if (state.sessionFlags.crushWarning) {
    delete state.sessionFlags.crushWarning;
  }

  // Track depth transition ticks
  state.depthTransitionTicks = Math.min(state.depthTransitionTicks + 1, 100);

  if (state.player.quietTicks > 0) {
    state.player.quietTicks -= 1;
  }

  if (state.pingCooldown > 0) {
    state.pingCooldown -= 1;
  }

  if (state.pingFlash > 0) {
    state.pingFlash -= 1;
  }

  if (state.recentPing > 0) {
    state.recentPing -= 1;
  }

  // Network alert decays slowly
  state.networkAlertLevel = clamp(state.networkAlertLevel - 0.3, 0, 100);
}

function moveContacts(state: GameState) {
  // Find active decoys and knuckles for AI attraction
  const activeDecoys = state.contacts.filter((c) => c.type === "decoy" && c.alive);
  const activeKnuckles = state.knuckles;

  for (const contact of state.contacts) {
    if (!contact.alive) {
      continue;
    }

    if (contact.revealedTicks > 0) {
      contact.revealedTicks -= 1;
    }

    // Decoy expiry — dies when revealedTicks reaches 0
    if (contact.type === "decoy") {
      if (contact.revealedTicks <= 0) {
        contact.alive = false;
      }
      continue; // decoys don't move
    }

    // Decoy attraction: submarines and destroyers investigate nearest active decoy
    // instead of the player when a decoy is within 60 units
    if (activeDecoys.length > 0 && (contact.type === "submarine" || contact.type === "destroyer" ||
        contact.type === "frigate" || contact.type === "hunter-killer" || contact.type === "noisemaker-sub") &&
        (contact.aiState === "track" || contact.aiState === "firing-solution" || contact.aiState === "investigate")) {
      const nearestDecoy = activeDecoys.reduce((best, d) => {
        const dDist = distanceTo(contact, d);
        return dDist < distanceTo(contact, best) ? d : best;
      });
      const decoyDist = distanceTo(contact, nearestDecoy);
      if (decoyDist < 60) {
        // Redirect toward decoy — break firing solution on player
        contact.lastKnownPlayerX = nearestDecoy.x;
        contact.lastKnownPlayerY = nearestDecoy.y;
        contact.aiState = "investigate";
        contact.detectionConfidence = Math.max(0, contact.detectionConfidence - 5);
      }
    }

    // Knuckle attraction: enemies may mistake knuckle for player
    if (activeKnuckles.length > 0 && (contact.type === "submarine" || contact.type === "destroyer" ||
        contact.type === "frigate" || contact.type === "hunter-killer" || contact.type === "noisemaker-sub") &&
        (contact.aiState === "track" || contact.aiState === "firing-solution" || contact.aiState === "investigate")) {
      for (const k of activeKnuckles) {
        if (k.depth !== contact.depth) continue;
        const kDist = distanceTo(contact, k);
        const pDist = distanceTo(contact, state.player);
        // If knuckle is closer to enemy than player, redirect
        if (kDist < pDist && kDist < 50) {
          contact.lastKnownPlayerX = k.x;
          contact.lastKnownPlayerY = k.y;
          contact.detectionConfidence = Math.max(0, contact.detectionConfidence - 3);
          break;
        }
      }
    }

    // Noise cloud interference: enemies inside cloud lose track
    const inNoiseCloud = state.noiseClouds.some((nc) =>
      Math.hypot(contact.x - nc.x, contact.y - nc.y) < nc.radius,
    );
    if (inNoiseCloud && (contact.type === "submarine" || contact.type === "destroyer" ||
        contact.type === "frigate" || contact.type === "hunter-killer" || contact.type === "noisemaker-sub")) {
      contact.detectionConfidence = Math.max(0, contact.detectionConfidence - 4);
      contact.alertLevel = Math.max(0, contact.alertLevel - 3);
    }

    const playerDistance = distanceTo(contact, state.player);
    const playerBearing = bearingFrom(contact, state.player);
    let speedMultiplier = 1;

    switch (contact.behavior) {
      case "patrol": {
        // Patrolling submarines/destroyers adjust heading based on AI state
        if ((contact.type === "submarine" || contact.type === "ambush-sub" || contact.type === "destroyer" ||
             contact.type === "frigate" || contact.type === "hunter-killer" || contact.type === "noisemaker-sub") &&
            (contact.aiState === "track" || contact.aiState === "firing-solution" || contact.aiState === "attack")) {
          // Wolf pack coordination: when network alert is high and multiple subs alive,
          // distribute approach bearings to converge from different angles
          let targetBearing = playerBearing;
          if (state.networkAlertLevel > 70 && (contact.type === "submarine" || contact.type === "noisemaker-sub")) {
            const aliveSubs = state.contacts.filter((c) => (c.type === "submarine" || c.type === "noisemaker-sub") && c.alive);
            if (aliveSubs.length > 1) {
              const subIdx = aliveSubs.indexOf(contact);
              // Spread approach angles by 120° / numSubs
              const offset = (subIdx / aliveSubs.length) * 360;
              targetBearing = wrapAngle(playerBearing + offset);
            }
          }
          contact.heading = wrapAngle(contact.heading + relativeBearing(contact.heading, targetBearing) * 0.22);
          speedMultiplier = 1.4;
        } else if ((contact.type === "submarine" || contact.type === "ambush-sub" || contact.type === "destroyer" ||
                    contact.type === "frigate" || contact.type === "hunter-killer" || contact.type === "noisemaker-sub") &&
                   contact.aiState === "investigate" && contact.lastKnownPlayerX !== null) {
          const investBearing = bearingFrom(contact, { x: contact.lastKnownPlayerX!, y: contact.lastKnownPlayerY! });
          contact.heading = wrapAngle(contact.heading + relativeBearing(contact.heading, investBearing) * 0.14);
          speedMultiplier = 1.2;
        } else {
          steerTowardAnchor(contact);
          speedMultiplier = 0.95;
        }
        break;
      }
      case "surface-run":
        if (contact.lastKnownPlayerX !== null && contact.lastKnownPlayerY !== null && state.hunt.stage !== "cold") {
          const interceptBearing = bearingFrom(contact, { x: contact.lastKnownPlayerX, y: contact.lastKnownPlayerY });
          contact.heading = wrapAngle(contact.heading + relativeBearing(contact.heading, interceptBearing) * 0.1);
          speedMultiplier = 1.1;
        } else {
          steerTowardAnchor(contact);
        }
        break;
      case "stalk": {
        // Monster movement scales with stage
        const stage = contact.monsterStage;
        const activeRadius = stage === "dormant" ? 55 : stage === "stalking" ? 110 : 220;
        const noisy = state.player.noise > 38;

        if (playerDistance < activeRadius || noisy || state.recentPing > 0) {
          const turnRate = stage === "approaching" || stage === "striking" ? 0.38 : 0.18;
          contact.heading = wrapAngle(contact.heading + relativeBearing(contact.heading, playerBearing) * turnRate);
        } else {
          contact.heading = wrapAngle(contact.heading + 0.6);
        }

        if (stage === "approaching") speedMultiplier = 1.3;
        if (stage === "striking") speedMultiplier = 1.7;
        break;
      }
      case "ambush": {
        // Ambush subs don't move until revealed
        if (contact.ambushRevealed) {
          // Post-reveal: aggressive pursuit
          const turnRate = 0.3;
          contact.heading = wrapAngle(contact.heading + relativeBearing(contact.heading, playerBearing) * turnRate);
          speedMultiplier = 1.4;
        }
        break;
      }
      case "leviathan-patrol": {
        // Movement handled by updateLeviathanAI (waypoint following)
        speedMultiplier = 1.0;
        break;
      }
      default:
        break;
    }

    // Collapse wall blocking for contacts too
    if (contact.speed > 0 && isBlockedByCollapse(
      contact.x + Math.cos(contact.heading * Math.PI / 180) * contact.speed,
      contact.y + Math.sin(contact.heading * Math.PI / 180) * contact.speed,
      contact.depth, state.collapseWalls,
    )) {
      contact.heading = wrapAngle(contact.heading + 90 + Math.random() * 90);
    }

    if (contact.speed > 0) {
      const radians = (contact.heading * Math.PI) / 180;
      const cnx = contact.x + Math.cos(radians) * contact.speed * speedMultiplier;
      const cny = contact.y + Math.sin(radians) * contact.speed * speedMultiplier;
      const cmove = moveWithCollision(contact.x, contact.y, cnx, cny, contact.depth);
      contact.x = cmove.x;
      contact.y = cmove.y;
      // Bounce heading off wall
      if (cmove.hitWall) {
        contact.heading = wrapAngle(contact.heading + 90 + Math.random() * 90);
      }
    }
  }
}

function applyPassiveSightings(state: GameState) {
  for (const contact of state.contacts) {
    if (!contact.alive) {
      continue;
    }

    const snapshot = getContactSnapshot(state, contact);

    if (contact.type === "boat" && snapshot.visible) {
      contact.seenByPeriscope = true;
      if (!state.sessionFlags.boatSighted) {
        state.sessionFlags.boatSighted = true;
        pushEntry(
          state, "terminal", "warning",
          `Surface contact: ${contact.label}. Patrol silhouette crossing the glass. Lock and fire — or they will call for help.`,
        );
        setCue(state, "contact-new");
      }
    }

    // Leviathan is always passively visible at range
    if (contact.type === "leviathan" && distanceTo(state.player, contact) < PING_RANGE * 1.5) {
      contact.revealedTicks = Math.max(contact.revealedTicks, 3);
    }

    // First submarine contact beat
    if ((contact.type === "submarine" || contact.type === "ambush-sub" || contact.type === "noisemaker-sub") && contact.revealedTicks > 0 && !state.sessionFlags.firstSubContact) {
      state.sessionFlags.firstSubContact = true;
      pushEntry(state, "terminal", "info", `${contact.label} painted on radar. Lock with L, fire with F.`);
      setCue(state, "contact-new");
    }

    // New contact detection — sonar blip when a contact first appears on radar
    const contactSeenFlag = `contactSeen-${contact.id}`;
    if (snapshot.visible && !state.sessionFlags[contactSeenFlag]) {
      state.sessionFlags[contactSeenFlag] = true;
      setCue(state, "contact-new");
    }
  }
}

function updateHuntDirector(state: GameState) {
  const hunters: Contact[] = [];
  let weightedX = 0;
  let weightedY = 0;
  let totalWeight = 0;
  let pressure =
    state.networkAlertLevel * 0.45 +
    Math.max(0, state.player.noise - 18) * 0.7 +
    (state.recentPing > 0 ? 14 : 0) +
    (state.player.depth === "surface" ? 18 : state.player.depth === "periscope" ? 8 : 0) -
    (state.player.quietTicks > 0 ? 8 : 0) -
    (state.player.bottomSitting ? 6 : 0);

  for (const contact of state.contacts) {
    if (!contact.alive || contact.type === "obstacle" || contact.type === "decoy") {
      continue;
    }

    let weight = 0;
    if (contact.aiState === "track") {
      weight = 14;
    } else if (contact.aiState === "firing-solution") {
      weight = 18;
    } else if (contact.aiState === "attack") {
      weight = 24;
    } else if (contact.type === "boat" && contact.detectionTimer > 0) {
      weight = 8 + contact.detectionTimer * 0.18;
    }

    if (weight <= 0) {
      continue;
    }

    hunters.push(contact);
    pressure += weight;

    const focusX = contact.lastKnownPlayerX ?? state.player.x;
    const focusY = contact.lastKnownPlayerY ?? state.player.y;
    weightedX += focusX * weight;
    weightedY += focusY * weight;
    totalWeight += weight;
  }

  pressure = clamp(pressure, 0, 100);

  let stage: HuntState["stage"] = "cold";
  if (pressure >= 82) stage = "kill";
  else if (pressure >= 62) stage = "contain";
  else if (pressure >= 38) stage = "fix";
  else if (pressure >= 18) stage = "search";

  if (stage === "cold") {
    state.hunt = emptyHuntState();
    return;
  }

  const focusX = totalWeight > 0 ? weightedX / totalWeight : state.player.x;
  const focusY = totalWeight > 0 ? weightedY / totalWeight : state.player.y;
  const radius =
    stage === "kill" ? 16 :
    stage === "contain" ? 24 :
    stage === "fix" ? 38 :
    54;
  const bearing = bearingFrom(state.player, { x: focusX, y: focusY });
  const previousStage = state.hunt.stage;

  state.hunt = {
    stage,
    pressure,
    focusX,
    focusY,
    radius,
    bearing,
    sourceIds: hunters.map((contact) => contact.id),
  };

  if (previousStage !== stage) {
    const stageText =
      stage === "kill" ? "Kill box forming. Multiple hunters converging." :
      stage === "contain" ? "Containment ring tightening around the last fix." :
      stage === "fix" ? "Hunt net has our approximate position." :
      "Enemy search pattern expanding through this sector.";
    pushEntry(state, "terminal", "warning", stageText);
  }

  for (const contact of state.contacts) {
    if (!contact.alive || contact.type === "obstacle" || contact.type === "decoy" || contact.type === "monster") {
      continue;
    }
    if (contact.aiState === "attack" && distanceTo(contact, state.player) < 24) {
      continue;
    }

    const offsetBearing = wrapAngle(bearing + 180 + spawnRoleBearingOffset(contact.spawnRole));
    const offsetDistance = Math.max(8, radius * (contact.type === "boat" ? 0.9 : 0.6) + contact.patrolRadius * 0.3);
    const focusPoint = {
      x: focusX + Math.cos((offsetBearing * Math.PI) / 180) * offsetDistance,
      y: focusY + Math.sin((offsetBearing * Math.PI) / 180) * offsetDistance,
    };

    contact.lastKnownPlayerX = focusPoint.x;
    contact.lastKnownPlayerY = focusPoint.y;
    contact.alertLevel = Math.max(
      contact.alertLevel,
      stage === "kill" ? 78 : stage === "contain" ? 62 : stage === "fix" ? 42 : 24,
    );
    contact.detectionConfidence = Math.max(
      contact.detectionConfidence,
      stage === "kill" ? 68 : stage === "contain" ? 52 : stage === "fix" ? 34 : 18,
    );

    if (contact.type !== "boat") {
      contact.aiState =
        stage === "search" ? "investigate" :
        stage === "fix" ? "track" :
        contact.aiState === "attack" ? "attack" : "firing-solution";
    }
  }
}

function updateEnemyAI(state: GameState) {
  for (const contact of state.contacts) {
    if (!contact.alive) continue;

    const dist = distanceTo(contact, state.player);
    const depthDelta = Math.abs(depthIndex(contact.depth) - depthIndex(state.player.depth));
    const sameDepthZone = depthDelta <= 1;

    if (contact.type === "submarine") {
      updateSubmarineAI(state, contact, dist, sameDepthZone);
    } else if (contact.type === "destroyer") {
      updateDestroyerAI(state, contact, dist);
    } else if (contact.type === "boat") {
      updateBoatDetection(state, contact);
    } else if (contact.type === "monster") {
      updateMonsterStage(state, contact, dist);
    } else if (contact.type === "echo-hunter") {
      updateEchoHunterAI(state, contact, dist);
    } else if (contact.type === "mimic") {
      updateMimicAI(state, contact);
    } else if (contact.type === "depth-worm") {
      updateDepthWormAI(state, contact, dist);
    } else if (contact.type === "the-choir") {
      updateChoirAI(state, contact, dist);
    } else if (contact.type === "frigate") {
      updateFrigateAI(state, contact, dist);
    } else if (contact.type === "hunter-killer") {
      updateHunterKillerAI(state, contact, dist);
    } else if (contact.type === "ambush-sub") {
      updateAmbushSubAI(state, contact, dist);
    } else if (contact.type === "noisemaker-sub") {
      updateNoisemakerSubAI(state, contact, dist, sameDepthZone);
    } else if (contact.type === "barnacle-swarm") {
      updateBarnacleSwarmAI(state, contact, dist);
    } else if (contact.type === "leviathan") {
      updateLeviathanAI(state, contact, dist);
    }
  }
}

function updateSubmarineAI(state: GameState, sub: Contact, dist: number, sameDepthZone: boolean) {
  // Thermal vent masking: player in vent cannot be distinguished from vent noise
  const playerInVent = !!state.sessionFlags.inVent;
  const noiseHigh = !playerInVent && state.player.noise > 35;
  const pingNearby = state.recentPing > 0 && dist < 75;
  const veryQuiet = (state.player.noise < 12 && state.player.quietTicks > 0) || playerInVent;
  const depthDelta = Math.abs(depthIndex(sub.depth) - depthIndex(state.player.depth));
  const depthEvasion = depthDelta > 1;
  const acrossThermo = crossesThermocline(state.player.depth, sub.depth);

  // Firing cooldown tick
  if (sub.firingCooldown > 0) sub.firingCooldown -= 1;

  // ── Depth hunting: enemy subs change depth to match player when tracking ──
  if ((sub.aiState === "track" || sub.aiState === "firing-solution" || sub.aiState === "attack") &&
      depthDelta > 0 && state.tick % 12 === 0) {
    // Move one band toward player's depth
    const subDI = depthIndex(sub.depth);
    const playerDI = depthIndex(state.player.depth);
    const newDI = subDI + (playerDI > subDI ? 1 : -1);
    const newDepth = DEPTH_ORDER[clamp(newDI, 0, DEPTH_ORDER.length - 1)];
    // Subs won't surface — they stay at periscope or below
    if (newDepth !== "surface") {
      sub.depth = newDepth;
      const huntFlag = `subHunt-${sub.id}`;
      if (!state.sessionFlags[huntFlag]) {
        state.sessionFlags[huntFlag] = true;
        pushEntry(state, "terminal", "warning", `${sub.label} changing depth — it's hunting us across layers.`);
      }
    }
  }

  // Thermocline degrades detection across the boundary
  const thermoMalus = acrossThermo ? 0.45 : 1.0;

  // Build detection confidence from noise and proximity
  if (sameDepthZone && (noiseHigh || pingNearby) && dist < 80) {
    const rise = (pingNearby ? 20 : 8) * thermoMalus;
    sub.detectionConfidence = clamp(sub.detectionConfidence + rise, 0, 100);
    sub.alertLevel = clamp(sub.alertLevel + (pingNearby ? 16 : 5) * thermoMalus, 0, 100);
    sub.lastKnownPlayerX = state.player.x;
    sub.lastKnownPlayerY = state.player.y;
  } else if (veryQuiet || depthEvasion) {
    // Depth change or deep quiet rapidly degrades solution
    sub.detectionConfidence = clamp(sub.detectionConfidence - 10, 0, 100);
    sub.alertLevel = clamp(sub.alertLevel - 3, 0, 100);
  } else {
    const decay = state.player.noise < 15 ? 2.5 : 0.6;
    sub.alertLevel = clamp(sub.alertLevel - decay, 0, 100);
    sub.detectionConfidence = clamp(sub.detectionConfidence - 1.5, 0, 100);
  }

  // 5-state AI machine: search → investigate → track → firing-solution → attack
  const prevState = sub.aiState;

  if (sub.alertLevel < 28) {
    sub.aiState = "search";
  } else if (sub.alertLevel < 58) {
    sub.aiState = "investigate";
  } else if (sub.alertLevel < 78 || dist > 35) {
    sub.aiState = "track";
  } else if (sub.detectionConfidence >= 85 && !veryQuiet && !depthEvasion) {
    // Has bearing solution — entering firing window
    sub.aiState = "attack";
  } else if (sub.detectionConfidence >= 65 && !veryQuiet && !depthEvasion) {
    sub.aiState = "firing-solution";
  } else {
    sub.aiState = "track";
  }

  // Transition narrations
  if (prevState === "search" && sub.aiState === "investigate" && !state.sessionFlags.enemyAlerted) {
    state.sessionFlags.enemyAlerted = true;
    pushEntry(state, "terminal", "warning", `${sub.label} is hunting. Something heard us. Reduce noise.`);
  }

  const firingSolFlag = `firingSolution-${sub.id}`;
  if (sub.aiState === "firing-solution" && prevState !== "firing-solution" && prevState !== "attack") {
    if (!state.sessionFlags[firingSolFlag]) {
      state.sessionFlags[firingSolFlag] = true;
      pushEntry(state, "terminal", "alert", `${sub.label} has a firing solution. Change depth or go silent NOW.`);
      setCue(state, "warning");
      recordIncident(state, "detection", sub.label, `${sub.label} has firing solution`);
    }
  }

  // Player broke the solution window — clear the flag so it can re-trigger
  if ((sub.aiState === "track" || sub.aiState === "investigate") &&
      (prevState === "firing-solution") &&
      state.sessionFlags[firingSolFlag]) {
    delete state.sessionFlags[firingSolFlag];
    pushEntry(state, "terminal", "info", `${sub.label} lost the solution. Keep evading.`);
  }

  // Network alert propagation when sub becomes highly alert
  const netAlertFlag = `netAlert-${sub.id}`;
  if (sub.alertLevel > 55 && !state.sessionFlags[netAlertFlag]) {
    state.sessionFlags[netAlertFlag] = true;
    state.networkAlertLevel = clamp(state.networkAlertLevel + 25, 0, 100);
  }
  // Reset network flag when sub stands down
  if (sub.alertLevel < 20 && state.sessionFlags[netAlertFlag]) {
    delete state.sessionFlags[netAlertFlag];
  }

  // Attack resolution: torpedo fire with cooldown (not just tick % 25)
  if (sub.aiState === "attack" && dist < 22 && sameDepthZone && sub.firingCooldown === 0) {
    sub.firingCooldown = 30;
    // Reposition after firing — loses confidence
    sub.detectionConfidence = clamp(sub.detectionConfidence - 28, 0, 100);
    setCue(state, "torpedo-incoming");
    // Create incoming torpedo projectile that travels toward the player
    const travelDist = Math.hypot(state.player.x - sub.x, state.player.y - sub.y);
    const duration = Math.max(3, Math.round(travelDist / 6)); // slightly faster than player torps
    const torp: IncomingTorpedo = {
      id: `itorp-${state.tick}-${sub.id}`,
      startX: sub.x,
      startY: sub.y,
      targetX: state.player.x,
      targetY: state.player.y,
      x: sub.x,
      y: sub.y,
      depth: sub.depth,
      createdTick: state.tick,
      duration,
      damage: 10,
      sourceLabel: sub.label,
      exploded: false,
    };
    state.incomingTorpedoes.push(torp);
    const impactSecs = Math.round(duration * 0.28);
    pushEntry(state, "terminal", "alert", `Torpedo in the water! Incoming from ${sub.label} — impact in ~${impactSecs}s. Change depth or evade!`);
  }
}

function updateDestroyerAI(state: GameState, destroyer: Contact, dist: number) {
  // Destroyers are surface vessels that detect via sonar and drop depth charges
  const playerInVent = !!state.sessionFlags.inVent;
  const noiseHigh = !playerInVent && state.player.noise > 35;
  const pingNearby = state.recentPing > 0 && dist < 80;
  const acrossThermo = crossesThermocline(state.player.depth, destroyer.depth);
  const veryQuiet = state.player.noise < 15 && state.player.speed === "silent";

  // Firing cooldown
  if (destroyer.firingCooldown > 0) destroyer.firingCooldown -= 1;

  // Surface exposure: destroyers see a surfaced player visually at close range
  const surfaceVisible = state.player.depth === "surface" && dist < 50;
  const periscopeDetectable = state.player.depth === "periscope" && dist < 30;

  // Build detection confidence — much faster if player is shallow
  const shallowBonus = surfaceVisible ? 22 : periscopeDetectable ? 10 : 0;
  // Thermocline degrades sonar detection of deep targets
  const thermoMalus = acrossThermo ? 0.5 : 1.0;

  if ((noiseHigh || pingNearby || surfaceVisible || periscopeDetectable) && dist < 90) {
    const baseRise = pingNearby ? 18 : 6;
    const rise = (baseRise * thermoMalus) + shallowBonus;
    destroyer.detectionConfidence = clamp(destroyer.detectionConfidence + rise, 0, 100);
    const alertRise = (pingNearby ? 14 : 4) * thermoMalus + (surfaceVisible ? 18 : periscopeDetectable ? 8 : 0);
    destroyer.alertLevel = clamp(destroyer.alertLevel + alertRise, 0, 100);
    destroyer.lastKnownPlayerX = state.player.x;
    destroyer.lastKnownPlayerY = state.player.y;
  } else if (veryQuiet) {
    // Silent running makes the sub nearly invisible to surface ships
    const decayMult = acrossThermo ? 2.5 : 1.0;
    destroyer.alertLevel = clamp(destroyer.alertLevel - 5 * decayMult, 0, 100);
    destroyer.detectionConfidence = clamp(destroyer.detectionConfidence - 8 * decayMult, 0, 100);
  } else {
    // Deeper player = harder to track, faster decay
    const decayMult = acrossThermo ? 1.8 : 1.0;
    destroyer.alertLevel = clamp(destroyer.alertLevel - 1.5 * decayMult, 0, 100);
    destroyer.detectionConfidence = clamp(destroyer.detectionConfidence - 2 * decayMult, 0, 100);
  }

  // Warn player about surface exposure
  if (surfaceVisible && !state.sessionFlags.surfaceExposureWarn) {
    state.sessionFlags.surfaceExposureWarn = true;
    pushEntry(state, "terminal", "alert", `${destroyer.label} has visual contact — we are on the surface. Dive!`);
  }

  // AI state transitions (simplified: search → investigate → track → attack)
  if (destroyer.alertLevel < 25) {
    destroyer.aiState = "search";
  } else if (destroyer.alertLevel < 55) {
    destroyer.aiState = "investigate";
  } else if (destroyer.detectionConfidence >= 60 && !veryQuiet) {
    destroyer.aiState = "attack";
  } else {
    destroyer.aiState = "track";
  }

  // Depth charge dropping
  if (
    destroyer.aiState === "attack" &&
    destroyer.firingCooldown === 0 &&
    destroyer.lastKnownPlayerX !== null &&
    destroyer.lastKnownPlayerY !== null
  ) {
    destroyer.firingCooldown = 35; // slower than sub torpedoes

    // Drop depth charges at estimated player position
    const targetDepth = state.player.depth;
    const targetDI = depthIndex(targetDepth);
    const confidence = destroyer.detectionConfidence;

    // Number of charges based on confidence
    const count = confidence > 80 ? 5 : confidence > 50 ? 3 : 1;

    const rng = createRng(state.tick * 7 + destroyer.x * 31);
    for (let i = 0; i < count; i++) {
      const spread = (count > 1 ? 12 : 0);
      const dc: DepthCharge = {
        id: `dc-${state.tick}-${destroyer.id}-${i}`,
        x: destroyer.lastKnownPlayerX + (rng() - 0.5) * spread,
        y: destroyer.lastKnownPlayerY + (rng() - 0.5) * spread,
        targetDepth,
        currentDepthIndex: 0, // starts at surface
        ticksToDetonate: 2 + targetDI * 8, // ~8 ticks per depth band
        exploded: false,
      };
      state.depthCharges.push(dc);
    }

    if (!state.sessionFlags[`dcWarned-${destroyer.id}`]) {
      state.sessionFlags[`dcWarned-${destroyer.id}`] = true;
      pushEntry(state, "terminal", "alert", `${destroyer.label} dropping depth charges. Change depth NOW.`);
    }
    setCue(state, "depth-charge");

    // Network alert
    state.networkAlertLevel = clamp(state.networkAlertLevel + 15, 0, 100);
  }
}

// ─── Eldritch enemy AI ──────────────────────────────────────────────────────

function updateEchoHunterAI(state: GameState, contact: Contact, dist: number) {
  // Echo-hunter only moves when the player pings
  // Between pings: stationary, invisible
  // On ping: teleports closer, becomes visible for 6 ticks

  if (contact.revealedTicks > 0) {
    contact.revealedTicks -= 0; // don't auto-decay, we manage visibility manually
  }

  if (state.recentPing > 0 && state.recentPing <= 1) {
    // Ping just happened — teleport closer
    const bearingToPlayer = bearingFrom(contact, state.player);
    const teleportDist = 20 + Math.random() * 10;
    const newDist = Math.max(5, dist - teleportDist);
    const radians = (bearingToPlayer * Math.PI) / 180;
    contact.x = contact.x + Math.cos(radians) * (dist - newDist);
    contact.y = contact.y + Math.sin(radians) * (dist - newDist);
    contact.revealedTicks = 6; // visible for 6 ticks after ping

    if (!state.sessionFlags.echoHunterWarn) {
      state.sessionFlags.echoHunterWarn = true;
      pushEntry(state, "terminal", "mystery", "Contact appeared on ping return. It wasn't there before. It's closer now.");
    }
  }

  // Strike when close
  const currentDist = distanceTo(contact, state.player);
  if (currentDist < 12 && contact.alive) {
    damagePlayer(state, 20, "Something struck the hull. It came from where we pinged.", "consumed");
    contact.firingCooldown = 40; // don't strike again immediately
  }
}

function updateMimicAI(state: GameState, contact: Contact) {
  // Mimic: appears as submarine or boat on radar
  // Torpedo passes through → reveals true form, teleports, adds corruption
  // Cannot be killed — must be avoided

  // Mimic disguise: it uses the submarine glyph until revealed
  if (!state.sessionFlags[`mimic-revealed-${contact.id}`]) {
    // Still disguised — behave like a normal submarine visually
    contact.heading = wrapAngle(contact.heading + 0.8);
  } else {
    // Revealed — drift slowly
    contact.heading = wrapAngle(contact.heading + 0.3);
  }
}

function updateDepthWormAI(state: GameState, contact: Contact, dist: number) {
  // Depth-worm: exists at all depths simultaneously
  // Slow but relentless pursuit, high corruption aura
  // Can be killed with 3 torpedo hits (hp=3)

  // Always turn toward player (slow)
  const bearingToPlayer = bearingFrom(contact, state.player);
  contact.heading = wrapAngle(contact.heading + relativeBearing(contact.heading, bearingToPlayer) * 0.12);

  // Match player depth (conceptually at all depths)
  contact.depth = state.player.depth;

  // Corruption aura
  if (dist < 30) {
    // Corruption applied per-tick via campaign system, but signal it via session flag
    if (!state.sessionFlags[`wormNear-${contact.id}`]) {
      state.sessionFlags[`wormNear-${contact.id}`] = true;
      pushEntry(state, "terminal", "mystery", "Hull sensors reading impossible. Something is at every depth at once.");
    }
    state.player.stress = clamp(state.player.stress + 0.5, 0, 100);
  }

  // Strike at close range
  if (dist < 10 && contact.alive && contact.firingCooldown === 0) {
    contact.firingCooldown = 25;
    damagePlayer(state, 12, "The worm coiled around the hull. Structural damage.", "consumed");
  }

  if (contact.firingCooldown > 0) contact.firingCooldown -= 1;
}

function updateChoirAI(state: GameState, contact: Contact, dist: number) {
  // The Choir: 4 contacts sharing a health pool
  // Killing one makes remaining faster + higher corruption aura
  // All choir members coordinate

  const choirMembers = state.contacts.filter((c) => c.type === "the-choir" && c.alive);
  const deadCount = state.contacts.filter((c) => c.type === "the-choir" && !c.alive).length;

  // Speed increases as members die
  contact.speed = 0.8 + deadCount * 0.3;

  // Turn toward player
  const bearingToPlayer = bearingFrom(contact, state.player);
  const turnRate = 0.15 + deadCount * 0.05;
  contact.heading = wrapAngle(contact.heading + relativeBearing(contact.heading, bearingToPlayer) * turnRate);

  // Corruption aura (increases with fewer members — killing Voices makes the song worse)
  if (dist < 40) {
    state.player.stress = clamp(state.player.stress + 0.8 + deadCount * 0.3, 0, 100);
    // Corruption escalation: proximity to active Choir corrupts the boat
    const corruptionRate = state.sessionFlags.artifactIntel ? 0.08 : 0.15;
    state.corruption = clamp(state.corruption + corruptionRate + deadCount * 0.05, 0, 100);
  }

  // Acoustic interference — heading drift when Choir is close and approaching/striking
  if (dist < 35 && (contact.monsterStage === "approaching" || contact.monsterStage === "striking")) {
    const driftScale = 0.6 + deadCount * 0.3;
    const rng = createRng(state.seed + state.tick * 3 + contact.id.charCodeAt(0));
    const drift = (rng() - 0.5) * driftScale;
    state.player.heading = wrapAngle(state.player.heading + drift);
    // Warn once per zone
    if (!state.sessionFlags.choirDrift) {
      state.sessionFlags.choirDrift = true;
      pushEntry(state, "terminal", "warning",
        "Helm is fighting the stick. The acoustic pattern is interfering with our gyroscope.");
    }
  }

  // Harmonic attack
  if (dist < 15 && contact.firingCooldown === 0 && choirMembers.length > 0) {
    contact.firingCooldown = 20 - deadCount * 3;
    damagePlayer(state, 8 + deadCount * 2, "The Choir harmonized. The hull resonated.", "consumed");
  }

  if (contact.firingCooldown > 0) contact.firingCooldown -= 1;

  // First sighting narration
  if (!state.sessionFlags.choirSighted && dist < 50) {
    state.sessionFlags.choirSighted = true;
    pushEntry(state, "terminal", "mystery",
      "Four contacts. Moving in formation. They're singing something the sonar can almost parse.");
    setCue(state, "monster");
  }

  // Escalation narration as Voices die
  if (deadCount === 1 && !state.sessionFlags.choirEscalate1) {
    state.sessionFlags.choirEscalate1 = true;
    pushEntry(state, "terminal", "mystery",
      "One Voice silenced. The others are singing louder. The frequency is shifting — the hull is vibrating.");
    setCue(state, "monster");
  }
  if (deadCount === 2 && !state.sessionFlags.choirEscalate2) {
    state.sessionFlags.choirEscalate2 = true;
    pushEntry(state, "terminal", "alert",
      "Two Voices remain. The harmonics have become a scream. Corruption readings are climbing fast.");
    setCue(state, "monster");
  }
  if (deadCount === 3 && !state.sessionFlags.choirEscalate3) {
    state.sessionFlags.choirEscalate3 = true;
    pushEntry(state, "terminal", "alert",
      "The last Voice is alone. It's not singing anymore — it's shrieking. Everything is resonating.");
    setCue(state, "monster");
  }
}

function resolveDepthCharges(state: GameState) {
  const DEPTH_ORDER_LEN = DEPTH_ORDER.length;

  for (const dc of state.depthCharges) {
    if (dc.exploded) continue;

    dc.ticksToDetonate -= 1;

    // Advance depth
    const targetDI = depthIndex(dc.targetDepth);
    if (dc.ticksToDetonate > 0) {
      dc.currentDepthIndex = Math.min(
        targetDI,
        Math.floor((1 - dc.ticksToDetonate / (2 + targetDI * 8)) * DEPTH_ORDER_LEN),
      );
    }

    if (dc.ticksToDetonate <= 0) {
      dc.exploded = true;
      dc.currentDepthIndex = targetDI;

      // Calculate damage
      const dist = Math.hypot(dc.x - state.player.x, dc.y - state.player.y);
      const playerDI = depthIndex(state.player.depth);
      const depthDelta = Math.abs(playerDI - targetDI);

      if (dist < 15 && depthDelta === 0) {
        damagePlayer(state, 15, "Direct depth charge hit. Hull breached.", "destroyed");
      } else if (dist < 15 && depthDelta === 1) {
        damagePlayer(state, 8, "Depth charge detonation nearby. Shockwave damage.", "destroyed");
      } else if (dist < 25 && depthDelta <= 1) {
        damagePlayer(state, 4, "Depth charge concussion. Minor hull stress.", "destroyed");
        state.player.stress = clamp(state.player.stress + 15, 0, 100);
      } else if (dist < 35) {
        // Near miss — stress only
        state.player.stress = clamp(state.player.stress + 8, 0, 100);
      }
    }
  }

  // Clean up exploded charges
  state.depthCharges = state.depthCharges.filter((dc) => !dc.exploded);
}

function resolveIncomingTorpedoes(state: GameState) {
  for (const torp of state.incomingTorpedoes) {
    if (torp.exploded) continue;

    const elapsed = state.tick - torp.createdTick;
    const progress = Math.min(1, elapsed / torp.duration);

    // Interpolate position
    torp.x = torp.startX + (torp.targetX - torp.startX) * progress;
    torp.y = torp.startY + (torp.targetY - torp.startY) * progress;

    if (progress >= 1) {
      torp.exploded = true;
      // Check distance to player at detonation (player may have moved)
      const dist = Math.hypot(torp.x - state.player.x, torp.y - state.player.y);
      const sameDepth = depthIndex(torp.depth) === depthIndex(state.player.depth);
      // Emergency blow evasion: 50% miss chance during rapid ascent
      const blowEvasion = state.player.emergencyBlowTicks > 0 && Math.random() < 0.5;
      if (blowEvasion && dist < 20) {
        pushEntry(state, "terminal", "info", "Emergency blow threw off their solution — torpedo missed!");
        state.player.stress = clamp(state.player.stress + 8, 0, 100);
        continue;
      }
      if (dist < 12 && sameDepth) {
        damagePlayer(state, torp.damage, `Torpedo impact from ${torp.sourceLabel}. They found us.`, "destroyed");
      } else if (dist < 20 && sameDepth) {
        damagePlayer(state, Math.floor(torp.damage * 0.4), `Torpedo detonation nearby from ${torp.sourceLabel}. Shockwave.`, "destroyed");
        state.player.stress = clamp(state.player.stress + 10, 0, 100);
      } else {
        pushEntry(state, "terminal", "info", "Enemy torpedo missed. Detonation off our stern.");
        state.player.stress = clamp(state.player.stress + 5, 0, 100);
      }
    }
  }

  // Clean up exploded torpedoes (keep for a few ticks for impact flash rendering)
  state.incomingTorpedoes = state.incomingTorpedoes.filter(
    (t) => !t.exploded || state.tick - t.createdTick <= t.duration + 3,
  );
}

function updateBoatDetection(state: GameState, boat: Contact) {
  if (!boat.seenByPeriscope) return;

  boat.detectionTimer += 1;

  if (boat.detectionTimer === 30) {
    pushEntry(
      state, "terminal", "warning",
      `${boat.label} is radioing our position. Enemy network alert rising.`,
    );
    // Alert propagation: nearby subs get more aggressive
    state.networkAlertLevel = clamp(state.networkAlertLevel + 30, 0, 100);
    for (const c of state.contacts) {
      if ((c.type === "submarine" || c.type === "noisemaker-sub" || c.type === "ambush-sub") && c.alive) {
        c.alertLevel = clamp(c.alertLevel + 20, 0, 100);
      }
    }
  }

  if (boat.detectionTimer === 60) {
    pushEntry(
      state, "terminal", "warning",
      `${boat.label} has a full position fix. Air support is inbound. Eliminate immediately.`,
    );
    state.networkAlertLevel = clamp(state.networkAlertLevel + 20, 0, 100);
  }

  // Air strike damage after 75 ticks of uninterrupted detection
  if (boat.detectionTimer >= 75 && state.tick % 30 === 0) {
    damagePlayer(state, 12, `Air cover strafing run from ${boat.label}'s coordinates.`, "destroyed");
  }
}

function updateMonsterStage(state: GameState, monster: Contact, dist: number) {
  const prevStage = monster.monsterStage;
  const noisy = state.player.noise > 45;
  const pingAggro = state.recentPing > 0 && dist < 65;

  // Stage determination based on distance and noise
  let newStage: MonsterStage;
  if (dist > 72 && !noisy) {
    newStage = "dormant";
  } else if (dist > 38) {
    newStage = noisy || pingAggro ? "stalking" : "dormant";
  } else if (dist > 16) {
    newStage = "approaching";
  } else {
    newStage = "striking";
  }

  // Pinging within range aggravates
  if (pingAggro && newStage === "dormant") newStage = "stalking";
  if (pingAggro && newStage === "stalking" && dist < 50) newStage = "approaching";

  monster.monsterStage = newStage;

  // Beat triggers on stage transitions
  if (prevStage !== newStage) {
    if (newStage === "stalking" && !state.sessionFlags.firstMonsterSuspicion) {
      state.sessionFlags.firstMonsterSuspicion = true;
      addLoreUnlock(state, "monster-note");
      pushEntry(state, "terminal", "mystery", "Something has turned our direction. Reduce noise — it tracks vibration.");
      maybeAddEventReaction(state, "first-monster");
    }
    if (newStage === "approaching" && !state.sessionFlags.monsterApproaching) {
      state.sessionFlags.monsterApproaching = true;
      state.compromised = true;
      addLoreUnlock(state, "monster-note");
      pushEntry(state, "terminal", "alert", "Unclassified contact closing fast. It has chosen us. Make distance now — flank speed.");
      setCue(state, "monster");
    }
    if (newStage === "striking" && !state.sessionFlags.monsterStriking) {
      state.sessionFlags.monsterStriking = true;
      pushEntry(state, "terminal", "alert", "It is on us. Go quiet NOW or we are finished.");
      setCue(state, "monster");
    }
    // Monster eases off — tell the player
    if ((prevStage === "approaching" || prevStage === "striking") && (newStage === "stalking" || newStage === "dormant")) {
      pushEntry(state, "terminal", "mystery", `Unclassified mass dropped to ${newStage}. The quiet worked.`);
    }
  }

  // Per-tick stage effects
  if (newStage === "stalking") {
    state.player.stress = clamp(state.player.stress + 0.5, 0, 100);
    // Early warning signs: faint interference in proximity at stalking stage
    // (communicated through advisory ticks, no extra state needed)
  } else if (newStage === "approaching") {
    state.player.stress = clamp(state.player.stress + 1.6, 0, 100);
  } else if (newStage === "striking") {
    if (state.player.quietTicks > 0) {
      // Quiet running may discourage it — push back to approaching
      monster.monsterStage = "approaching";
    } else if (state.tick % 20 === 0) {
      damagePlayer(state, 16, "Massive pressure impact. The hull screams.", "destroyed");
    }
    // Instant consumed if within lethality range and not going quiet
    if (dist < 8 && state.player.quietTicks === 0) {
      finishMission(state, "failed", "consumed");
      pushEntry(state, "terminal", "alert", "It has us. Signal lost inside unidentified mass.");
      setCue(state, "monster");
    }
  }
}

// ─── Forced monster encounter spawning ──────────────────────────────────────
// First encounter: 30s (~107 ticks). After that: every 120s (~428 ticks).
const FIRST_MONSTER_DEADLINE_TICKS = 107;
const RECURRING_MONSTER_DEADLINE_TICKS = 428;

function maybeForceMonsterSpawn(state: GameState) {
  if (state.phase !== "hunting") return;

  // Don't force-spawn monsters in zones with monsterPresence "none" (e.g. training-ops)
  if (state.sessionFlags.noMonsterSpawns) return;

  // Check if any alive monster/eldritch is actively engaging (stalking or closer, or within 50u)
  const MONSTER_TYPES: ContactType[] = ["monster", "echo-hunter", "mimic", "depth-worm", "the-choir", "barnacle-swarm", "leviathan"];
  const hasActiveMonster = state.contacts.some((c) => {
    if (!c.alive || !MONSTER_TYPES.includes(c.type)) return false;
    if (c.monsterStage === "stalking" || c.monsterStage === "approaching" || c.monsterStage === "striking") return true;
    return distanceTo(state.player, c) < 50;
  });
  if (hasActiveMonster) {
    state.lastMonsterEncounterTick = state.tick;
    return;
  }

  const ticksSinceLast = state.tick - state.lastMonsterEncounterTick;
  const deadline = state.monsterSpawnCounter === 0 ? FIRST_MONSTER_DEADLINE_TICKS : RECURRING_MONSTER_DEADLINE_TICKS;

  if (ticksSinceLast < deadline) return;

  // Force-spawn a monster near the player
  const rng = createRng(state.seed + state.tick * 137 + state.monsterSpawnCounter * 53);
  const spawnId = `monster-forced-${state.monsterSpawnCounter + 1}`;
  const playerDepth = state.player.depth === "surface" ? "deep" : state.player.depth;

  // Spawn 25-45 units away — close enough to engage quickly
  const pos = findPassablePoint(rng, state.player.x, state.player.y, 25, 45, 80, playerDepth);
  if (!pos) return;

  const heading = bearingFrom(pos, state.player); // face toward player immediately

  const monster: Contact = {
    id: spawnId,
    type: "monster",
    label: "Unclassified Mass",
    x: pos.x,
    y: pos.y,
    heading,
    speed: 1.3,
    depth: playerDepth,
    alive: true,
    hp: 99,
    behavior: "stalk",
    revealedTicks: 0,
    seenByPeriscope: false,
    aiState: "search" as EnemyAiState,
    alertLevel: 0,
    lastKnownPlayerX: null,
    lastKnownPlayerY: null,
    firingCooldown: 0,
    detectionConfidence: 0,
    monsterStage: "stalking" as MonsterStage, // start already stalking
    detectionTimer: 0,
    ambushRevealed: false,
    noiseDecoyCount: 0,
    patrolRoute: null,
    patrolRouteIndex: 0,
    helicopterCooldown: 0,
    towedArrayAngle: 0,
    spawnGroupId: "forced-monster",
    spawnRole: "anomaly",
    anchorX: pos.x,
    anchorY: pos.y,
    patrolRadius: 18,
  };

  state.contacts.push(monster);
  state.monsterSpawnCounter += 1;
  state.lastMonsterEncounterTick = state.tick;

  // Ominous warning
  pushEntry(state, "terminal", "mystery", "Hydrophone spike. Something large just appeared on the scope — close.");
  setCue(state, "monster");
}

function applyPing(state: GameState) {
  if (state.pingCooldown > 0 || state.phase === "complete" || state.phase === "failed") {
    return;
  }

  // Passive sonar mode blocks active ping
  if (state.player.passiveSonar) {
    pushEntry(state, "terminal", "warning", "Passive sonar mode — active ping disabled. Toggle with 'passive sonar'.");
    return;
  }

  const sonarOrder = issueStationOrder(state, "sonar", {
    pressure: 14,
    fatigue: 5,
    commandHeat: 6,
  });
  const autoCrew = state.crewRoster.members.length === 0;

  // Depth-dependent sonar effectiveness + battery factor
  const batteryFactor = state.player.battery < 25 ? 0.65 : state.player.battery < 50 ? 0.82 : 1.0;
  const depthFactor = DEPTH_PING_MULT[state.player.depth];
  const sonarEff = state.stationEfficiency.sonar;
  // Thermal vent interference reduces ping range
  const ventPenalty = state.sessionFlags.inVent ? 0.6 : 1.0;
  const effectiveRange =
    PING_RANGE *
    batteryFactor *
    depthFactor *
    state.loadoutMods.sonarRangeMultiplier *
    sonarEff *
    ventPenalty *
    (autoCrew ? 1 : sonarOrder.quality);

  state.pingCooldown = 14;
  state.pingFlash = 6;
  state.recentPing = 10;

  for (const contact of state.contacts) {
    if (!contact.alive) {
      continue;
    }

    const distance = distanceTo(state.player, contact);
    const depthDelta = Math.abs(depthIndex(state.player.depth) - depthIndex(contact.depth));
    const acrossThermo = crossesThermocline(state.player.depth, contact.depth);

    // Can detect at same depth or adjacent, but thermocline degrades reveal duration
    if (distance <= effectiveRange && depthDelta <= 1 && contact.type !== "boat") {
      const baseTicks = contact.type === "monster" ? 4 : 15;
      // Thermocline cuts reveal time in half
      contact.revealedTicks = acrossThermo ? Math.ceil(baseTicks * 0.5) : baseTicks;
    }
  }

  const rangeNote = batteryFactor < 1.0 ? " Low battery degrading range." : "";
  const depthNote = depthFactor < 0.9 ? ` ${state.player.depth === "surface" ? "Surface noise" : "Pressure distortion"} degrading sonar — ${Math.round(depthFactor * 100)}% effectiveness.` : "";
  const crewNote =
    !autoCrew && !sonarOrder.staffed
      ? " Sonar watch is unmanned — returns are faint."
      : !autoCrew && sonarOrder.readiness < 35
        ? " Sonar watch is overloaded — contact picture is smeared."
        : "";
  pushEntry(state, "terminal", "info", `Sonar ping away.${depthNote}${rangeNote}${crewNote}`);
  setCue(state, "ping");

  // Scan summary — count what the ping revealed
  const revealed = state.contacts.filter((c) => c.alive && c.revealedTicks > 0);
  const subs = revealed.filter((c) => c.type === "submarine" || c.type === "ambush-sub" || c.type === "noisemaker-sub");
  const warships = revealed.filter((c) => c.type === "destroyer" || c.type === "frigate" || c.type === "hunter-killer");
  const boats = revealed.filter((c) => c.type === "boat");
  const hostiles = revealed.filter((c) => c.type !== "obstacle" && c.type !== "decoy");
  const threats = hostiles.filter((c) => c.aiState === "firing-solution" || c.aiState === "attack");

  if (hostiles.length > 0) {
    const parts: string[] = [];
    if (subs.length > 0) parts.push(`${subs.length} sub${subs.length > 1 ? "s" : ""}`);
    if (warships.length > 0) parts.push(`${warships.length} warship${warships.length > 1 ? "s" : ""}`);
    if (boats.length > 0) parts.push(`${boats.length} surface`);
    const eldritch = revealed.filter((c) => c.type === "echo-hunter" || c.type === "mimic" || c.type === "depth-worm" || c.type === "the-choir" || c.type === "monster");
    if (eldritch.length > 0) parts.push(`${eldritch.length} unknown`);
    const threatTag = threats.length > 0 ? ` — ${threats.length} hostile${threats.length > 1 ? "s" : ""} tracking us` : "";
    pushEntry(state, "terminal", threats.length > 0 ? "warning" : "info",
      `Returns: ${parts.join(", ")}${threatTag}.`);
  } else if (revealed.length === 0) {
    pushEntry(state, "terminal", "info", "No contacts. Clear water.");
  }
}

function cycleTarget(state: GameState) {
  const weaponsOrder = issueStationOrder(state, "torpedo", {
    pressure: 5,
    fatigue: 2,
    commandHeat: 3,
  });
  const candidates = state.contacts
    .filter((contact) => contact.alive)
    .map((contact) => ({ contact, snapshot: getContactSnapshot(state, contact) }))
    .filter(({ contact, snapshot }) => snapshot.visible && contact.type !== "monster" && contact.type !== "obstacle" && contact.type !== "decoy" && contact.type !== "leviathan" && contact.type !== "barnacle-swarm")
    .sort((left, right) => {
      const leftThreat = left.contact.aiState === "attack" ? 40 : left.contact.aiState === "firing-solution" ? 28 : left.contact.aiState === "track" ? 18 : 0;
      const rightThreat = right.contact.aiState === "attack" ? 40 : right.contact.aiState === "firing-solution" ? 28 : right.contact.aiState === "track" ? 18 : 0;
      const leftScore = leftThreat + left.contact.detectionTimer * 0.2 - left.snapshot.distance * 0.18;
      const rightScore = rightThreat + right.contact.detectionTimer * 0.2 - right.snapshot.distance * 0.18;
      return rightScore - leftScore;
    });

  if (candidates.length === 0) {
    pushEntry(state, "terminal", "warning", "No valid target picture. Find it properly first.");
    return;
  }

  const currentIndex = candidates.findIndex(({ contact }) => contact.id === state.targetId);
  const nextTarget = candidates[(currentIndex + 1) % candidates.length];

  state.targetId = nextTarget.contact.id;
  state.lockSolution = {
    targetId: nextTarget.contact.id,
    bearing: clamp(32 - Math.abs(nextTarget.snapshot.relativeBearing) * 0.45, 8, 36) * weaponsOrder.quality,
    range: clamp(36 - Math.max(0, nextTarget.snapshot.distance - TORPEDO_RANGE) * 0.7, 10, 42) * weaponsOrder.quality,
    depth: clamp(40 - Math.abs(depthIndex(state.player.depth) - depthIndex(nextTarget.contact.depth)) * 18, 8, 40) * weaponsOrder.quality,
    signature: clamp(nextTarget.contact.revealedTicks * 7 + nextTarget.contact.detectionConfidence * 0.3 + (nextTarget.contact.seenByPeriscope ? 18 : 0), 14, 48) * weaponsOrder.quality,
    weakestAxis: null,
  };
  updateStoredLockProgress(state);
  pushEntry(
    state,
    "terminal",
    "info",
    `Tracking ${nextTarget.contact.label}. Hold bearing ${Math.round(nextTarget.snapshot.bearing)} and build a firing solution.${!weaponsOrder.staffed ? " Fire control is unmanned." : weaponsOrder.readiness < 35 ? " Fire control is strained." : ""}`,
  );
}

function updateLock(state: GameState) {
  if (!state.targetId) {
    return;
  }

  const target = state.contacts.find((contact) => contact.id === state.targetId);

  if (!target || !target.alive) {
    state.targetId = null;
    state.lockProgress = 0;
    return;
  }

  const snapshot = getContactSnapshot(state, target);

  if (!snapshot.visible) {
    state.lockProgress = clamp(state.lockProgress - 18, 0, 100);
    if (state.lockProgress === 0) {
      pushEntry(state, "terminal", "warning", "Target lock dissolved. The sea stole the outline.");
      state.targetId = null;
    }
    return;
  }

  const roster = refreshCrewRoster(state.crewRoster);
  const weaponsEff = state.stationEfficiency.weapons;
  const weaponsReadiness = roster.stationStatus.torpedo.readiness / 100;
  const sonarReadiness = roster.stationStatus.sonar.readiness / 100;
  const aligned = Math.abs(snapshot.relativeBearing) <= 18;
  const alignmentBonus = (aligned ? 14 : 7) * weaponsEff * weaponsReadiness * (0.75 + sonarReadiness * 0.25);

  // Battery penalty: low battery degrades lock settle rate
  const batteryFactor = state.player.battery < 25 ? 0.4 : state.player.battery < 45 ? 0.7 : 1.0;

  // Stress drift: high stress causes lock to slip
  const readinessDrift = weaponsReadiness < 0.35 ? -4 : weaponsReadiness < 0.55 ? -2 : 0;
  const stressDrift = state.player.stress > 75 ? -3 : state.player.stress > 60 ? -1.5 : 0;

  const outOfRange = snapshot.distance > TORPEDO_RANGE;
  const rangePenalty = outOfRange ? 5 : 0;

  const prevLock = state.lockProgress;
  state.lockProgress = clamp(
    state.lockProgress + (alignmentBonus * batteryFactor) + stressDrift + readinessDrift - rangePenalty,
    0,
    100,
  );

  // Active tracking sustains sonar contact — locked target stays revealed
  // as long as we maintain any lock progress (simulates continuous passive tracking)
  if (state.lockProgress > 0 && target.revealedTicks < 3) {
    target.revealedTicks = 3; // sustain minimum visibility while tracking
  }

  // Emit specific advisories about lock degradation factors (rate-limited per factor)
  if (state.tick % 18 === 0 && state.lockProgress < 100 && state.lockProgress > 10) {
    const problems: string[] = [];
    if (outOfRange) problems.push(`target beyond torpedo range (${Math.round(snapshot.distance)}/${TORPEDO_RANGE}u)`);
    if (!aligned) problems.push(`bearing off — turn toward target (${Math.round(Math.abs(snapshot.relativeBearing))}° off-bow)`);
    if (batteryFactor < 1) problems.push(`low battery degrading fire control (${Math.round(state.player.battery)}%)`);
    if (stressDrift < 0) problems.push(`crew stress causing lock drift (${Math.round(state.player.stress)}%)`);
    if (readinessDrift < 0) problems.push(`fire control watch saturated (${Math.round(weaponsReadiness * 100)} readiness)`);

    if (problems.length > 0 && state.lockProgress < prevLock + 2) {
      const flagKey = `lock-advisory-${state.tick}`;
      if (!state.sessionFlags[flagKey]) {
        state.sessionFlags[flagKey] = true;
        pushEntry(state, "terminal", "warning", `Lock degraded: ${problems.join("; ")}.`);
      }
    }
  }

  // Fire-ready notification
  if (prevLock < 100 && state.lockProgress >= 100 && !state.sessionFlags["lock-ready-announced"]) {
    state.sessionFlags["lock-ready-announced"] = true;
    const tType = state.loadoutMods.torpedoType;
    pushEntry(state, "terminal", "info", `Lock complete — ${tType} torpedo ready. Press F or type FIRE.`);
  }
  // Reset ready flag if lock drops
  if (state.lockProgress < 100) {
    state.sessionFlags["lock-ready-announced"] = false;
  }

  // Guided torpedo early-fire notification
  if (state.loadoutMods.torpedoType === "guided" && prevLock < 70 && state.lockProgress >= 70 && !state.sessionFlags["guided-ready-announced"]) {
    state.sessionFlags["guided-ready-announced"] = true;
    pushEntry(state, "terminal", "info", "Guided lock threshold reached (70%) — can fire now. Full lock at 100% improves accuracy.");
  }
  if (state.lockProgress < 70) {
    state.sessionFlags["guided-ready-announced"] = false;
  }
}

function damagePlayer(state: GameState, amount: number, cause: string, ending?: EndingType) {
  const effectiveAmount = amount * state.loadoutMods.damageMultiplier;
  state.player.hull = clamp(state.player.hull - effectiveAmount, 0, 100);
  pushEntry(state, "terminal", "alert", cause);
  setCue(state, "damage");
  recordIncident(state, "damage", cause, cause, -Math.round(effectiveAmount));

  // Crew casualties from significant hits
  if (effectiveAmount > 2 && state.crewRoster.members.length > 0) {
    const rng = createRng(state.seed + state.tick * 31);
    const prevAlive = state.crewRoster.members.filter((m) => m.alive).length;
    applyCrewDamage(state, effectiveAmount, rng);
    const nowAlive = state.crewRoster.members.filter((m) => m.alive).length;
    // Report crew casualties
    if (nowAlive < prevAlive) {
      const dead = state.crewRoster.members.find((m) => !m.alive && m.station === null);
      if (dead) {
        pushEntry(state, "terminal", "alert", `We've lost ${dead.name}.`);
      }
    }
    // Report crew injuries
    for (const m of state.crewRoster.members) {
      if (m.alive && m.injury > 0 && !state.sessionFlags[`crew-injury-${m.id}`]) {
        state.sessionFlags[`crew-injury-${m.id}`] = true;
        pushEntry(state, "terminal", "warning", `${m.name} injured in the blast.`);
      }
    }
  }

  // Behavior tracking
  maybeAddEventReaction(state, "first-damage");
  if (state.player.hull < 15 && !state.sessionFlags["near-death-tracked"]) {
    state.sessionFlags["near-death-tracked"] = true;
    state.behaviorProfile.nearDeathCount++;
    maybeAddEventReaction(state, "near-death");
  }

  // Track warning
  state.behaviorProfile.lastWarningTick = state.tick;
  state.behaviorProfile.lastWarningHeeded = false;

  if (state.player.hull <= 0 && ending) {
    finishMission(state, "failed", ending);
  }
}

function resolveHazards(state: GameState) {
  // Monster damage/death is handled by updateMonsterStage.
  // This function only handles obstacle collisions.
  // Grace period: no collision damage for first 30 ticks so player can orient.
  if (state.tick < 30) return;
  const hazard = getNearestHazard(state);
  if (!hazard) return;

  const { contact, snapshot } = hazard;

  if (contact.type === "obstacle" && snapshot.distance < 8) {
    damagePlayer(state, 18, `Impact with ${contact.label}. The hull complains in sharp numbers.`, "destroyed");
  }
}

// Proximity alert: fire a distinct chirp when hostile contacts are dangerously close
function checkProximityAlert(state: GameState) {
  // Only alert every 8 ticks to avoid spam
  if (state.tick % 8 !== 0) return;

  const PROX_ALERT_DIST = 18;
  const playerDI = depthIndex(state.player.depth);
  let closest: Contact | null = null;
  let closestDist = Infinity;
  for (const c of state.contacts) {
    if (!c.alive) continue;
    if (c.type === "obstacle" || c.type === "decoy") continue;
    const dist = distanceTo(state.player, c);
    const depthDelta = Math.abs(playerDI - depthIndex(c.depth));
    if (dist < PROX_ALERT_DIST && depthDelta <= 1 && dist < closestDist) {
      closest = c;
      closestDist = dist;
    }
  }
  if (closest) {
    setCue(state, "proximity-alert");
    const brg = Math.round(bearingFrom(state.player, closest));
    const typeLabel = closest.type === "submarine" || closest.type === "ambush-sub" || closest.type === "noisemaker-sub"
      ? "submarine" : closest.type === "destroyer" || closest.type === "frigate" || closest.type === "hunter-killer"
      ? "warship" : closest.type === "boat" ? "surface contact" : "contact";
    const proxFlag = `proxAlert-${state.tick}`;
    if (!state.sessionFlags[proxFlag]) {
      state.sessionFlags[proxFlag] = true;
      pushEntry(state, "terminal", "warning",
        `Proximity: ${typeLabel} bearing ${brg}, range ${closestDist.toFixed(0)}. ${closest.aiState === "attack" || closest.aiState === "firing-solution" ? "HOSTILE — evade now." : "Close the distance or break away."}`);
    }
  }
}

function maybeAddNarration(state: GameState) {
  // Artifact intel narration — fires once in the final zone
  if (state.sessionFlags.artifactIntel && !state.sessionFlags.artifactIntelNarrated && state.tick > 5) {
    state.sessionFlags.artifactIntelNarrated = true;
    pushEntry(state, "terminal", "mystery",
      "ORPHEUS has cross-referenced NOVEMBER-7's data with the signal source ahead. Corruption resistance improved.");
    pushEntry(state, "terminal", "mystery",
      "The recording contains acoustic countermeasures. ORPHEUS is deploying them passively — eldritch interference reduced by half.");
  }

  if (state.player.battery < 35 && !state.sessionFlags.lowBattery) {
    state.sessionFlags.lowBattery = true;
    pushEntry(state, "terminal", "warning", "Battery below thirty-five. Sonar range and lock rate are degrading.");
    setCue(state, "warning");
    state.behaviorProfile.lastWarningTick = state.tick;
    state.behaviorProfile.lastWarningHeeded = false;
  }

  if (state.player.battery < 20 && !state.sessionFlags.criticalBattery) {
    state.sessionFlags.criticalBattery = true;
    pushEntry(state, "terminal", "alert", "Battery critical. Sonar is compromised. Switch to silent immediately.");
    setCue(state, "warning");
  }

  if (state.player.stress > 70 && !state.sessionFlags.highStress) {
    state.sessionFlags.highStress = true;
    pushEntry(state, "terminal", "warning", "Stress elevated. Lock is drifting. The bolts are beginning to pray.");
    setCue(state, "warning");
  }

  if (state.networkAlertLevel > 30 && !state.sessionFlags.networkAlertRising) {
    state.sessionFlags.networkAlertRising = true;
    pushEntry(state, "terminal", "info", "Network alert rising. The enemy knows something is here. Reduce your noise profile.");
    recordIncident(state, "alert", "network", "Alert crossed 30 — enemy aware", Math.round(state.networkAlertLevel));
  }

  if (state.networkAlertLevel > 50 && !state.sessionFlags.networkAlertHigh) {
    state.sessionFlags.networkAlertHigh = true;
    pushEntry(state, "terminal", "warning", "Network alert HIGH. Patrols converging. Go quiet and change depth — they are sharing our position.");
    setCue(state, "warning");
    recordIncident(state, "alert", "network", "Alert crossed 50 — patrols converging", Math.round(state.networkAlertLevel));
  }

  if (state.networkAlertLevel > 75 && !state.sessionFlags.networkAlertCritical) {
    state.sessionFlags.networkAlertCritical = true;
    pushEntry(state, "terminal", "alert", "Network alert CRITICAL. All contacts coordinating. They have our track — evade at all costs.");
    setCue(state, "warning");
    recordIncident(state, "alert", "network", "Alert crossed 75 — coordinated pursuit", Math.round(state.networkAlertLevel));
  }

  // ─── Family-specific objective resolution ───
  const obj = state.objective;

  if (obj.family === "patrol-hunt") {
    // Standard: kill all targets, then extract
    if (
      obj.subsDestroyed >= obj.requiredSubs &&
      obj.boatsDestroyed >= obj.requiredBoats &&
      state.phase !== "extraction"
    ) {
      transitionToExtraction(state);
    }
  } else if (obj.family === "silent-transit") {
    // Transit: stays in "hunting" phase the entire mission. No kill gate.
    // The player wins by reaching extraction radius. Alert ceiling is the live threat.
    resolveTransitObjective(state);
  } else if (obj.family === "recovery") {
    // Recovery: reach recovery site, hold position, then extract
    resolveRecoveryObjective(state);
  }
}

function transitionToExtraction(state: GameState) {
  state.phase = "extraction";

  const enemyHot = state.contacts.some(
    (c) => c.type === "submarine" && c.alive && (c.aiState === "firing-solution" || c.aiState === "attack"),
  );
  const networkHot = state.networkAlertLevel > 40;
  const monsterClose = state.contacts.some(
    (c) => c.type === "monster" && c.alive && (c.monsterStage === "approaching" || c.monsterStage === "striking"),
  );

  if (monsterClose || (enemyHot && networkHot)) {
    state.extractionHeat = "hunted";
  } else if (enemyHot || networkHot) {
    state.extractionHeat = "hot";
  } else {
    state.extractionHeat = "clean";
  }

  const heatNote =
    state.extractionHeat === "hunted"
      ? "Running HUNTED — every contact is converging."
      : state.extractionHeat === "hot"
        ? "Extraction CONTESTED — enemy network is aware."
        : "CLEAN run — enemies unalerted.";

  const dist = distanceTo(state.player, state.objective.extraction).toFixed(1);

  if (state.objective.family === "silent-transit") {
    pushEntry(
      state, "terminal", "info",
      `Extraction corridor is open — ${dist} NM bearing ${Math.round(bearingFrom(state.player, state.objective.extraction))}. ${heatNote}`,
    );
    pushEntry(state, "terminal", "mystery", "The corridor does not care whether you kill. It cares whether you are seen.");
  } else {
    pushEntry(
      state, "terminal", "info",
      `Objectives complete. Break for extraction — ${dist} NM bearing ${Math.round(bearingFrom(state.player, state.objective.extraction))}. ${heatNote}`,
    );
  }
}

function resolveTransitObjective(state: GameState) {
  const obj = state.objective;
  if (state.phase === "complete" || state.phase === "failed") return;

  // ─── Alert ceiling check (runs every tick, in any phase) ───
  if (obj.alertCeiling > 0 && state.networkAlertLevel >= obj.alertCeiling && !state.sessionFlags.corridorLockdown) {
    state.sessionFlags.corridorLockdown = true;
    pushEntry(state, "terminal", "alert",
      `Network alert has reached ${Math.round(state.networkAlertLevel)}. Corridor lockdown — all contacts converging on last known position.`);
    setCue(state, "warning");
    for (const c of state.contacts) {
      if (c.alive && c.type !== "obstacle" && c.type !== "decoy") {
        c.alertLevel = 100;
        c.aiState = "track";
        c.lastKnownPlayerX = state.player.x;
        c.lastKnownPlayerY = state.player.y;
      }
    }
  }

  // ─── Progressive lockdown: after corridor lockdown, enemies re-acquire every 10 ticks ───
  if (state.sessionFlags.corridorLockdown && state.tick % 10 === 0) {
    for (const c of state.contacts) {
      if (c.alive && c.type !== "obstacle" && c.type !== "decoy") {
        c.alertLevel = clamp(c.alertLevel + 8, 0, 100);
        c.lastKnownPlayerX = state.player.x;
        c.lastKnownPlayerY = state.player.y;
      }
    }
  }

  // ─── Transit narration milestones ───
  if (state.networkAlertLevel > 30 && !state.sessionFlags.transitTense) {
    state.sessionFlags.transitTense = true;
    pushEntry(state, "terminal", "warning", "Network is tightening. Patrol intervals are shortening. Consider going quiet.");
  }
  if (state.networkAlertLevel > 50 && !state.sessionFlags.transitCritical) {
    state.sessionFlags.transitCritical = true;
    pushEntry(state, "terminal", "alert", "Network alert critical. One more noise spike and the corridor collapses.");
  }

  // ─── Extraction: player reaches extraction radius directly ───
  const distToExtract = distanceTo(state.player, state.objective.extraction);
  if (distToExtract <= EXTRACTION_RADIUS) {
    // Determine ending based on alert level at moment of extraction
    const ending: EndingType = state.networkAlertLevel < 15
      ? "ghost-extraction"
      : "detected-extraction";
    finishMission(state, "complete", ending);
  }
}

function applyKillAlertPenalty(state: GameState, targetLabel: string) {
  if (state.objective.family === "silent-transit" && state.objective.killAlertPenalty > 0) {
    state.networkAlertLevel = clamp(
      state.networkAlertLevel + state.objective.killAlertPenalty, 0, 100,
    );
    pushEntry(state, "terminal", "warning",
      `Kill registered. Network alert +${state.objective.killAlertPenalty}. The corridor heard that.`);
  }
}

const RECOVERY_RADIUS = 25;

function resolveRecoveryObjective(state: GameState) {
  const obj = state.objective;
  if (!obj.recoverySite || obj.recoveryComplete) return;

  const distToSite = distanceTo(state.player, obj.recoverySite);

  // Notify player of recovery site bearing
  if (!state.sessionFlags.recoverySiteRevealed) {
    state.sessionFlags.recoverySiteRevealed = true;
    const brg = Math.round(bearingFrom(state.player, obj.recoverySite));
    const dist = distToSite.toFixed(1);
    pushEntry(state, "terminal", "mystery", `ORPHEUS has a fix on the signal source — ${dist} NM bearing ${brg}. Proceed to recovery site.`);
  }

  if (distToSite <= RECOVERY_RADIUS) {
    // Player is at recovery site — accumulate progress
    if (!state.sessionFlags.recoveryStarted) {
      state.sessionFlags.recoveryStarted = true;
      pushEntry(state, "terminal", "info", "Recovery site reached. ORPHEUS is beginning data extraction. Hold position.");
      setCue(state, "terminal");
    }

    obj.recoveryProgress += 1;

    // Apply corruption during recovery
    if (obj.recoveryCorruptionPerTick > 0) {
      state.corruption = Math.min(100, state.corruption + obj.recoveryCorruptionPerTick);
    }

    // Narration milestones during recovery — use zone's authored narrative if available
    const narrativeSource = obj.recoveryNarrative.length > 0 ? obj.recoveryNarrative : [
      "ORPHEUS is receiving. Signal is fragmented — the cadence is wrong.",
      "The data contains acoustic signatures that do not match any known vessel class.",
      "ORPHEUS has gone quiet. When asked, it says: 'I am reading something written for me.'",
      "The crew can hear it now — a low vibration through the hull. Not mechanical.",
      "ORPHEUS says the recording predates the wreck by centuries. That is not possible.",
      "The signal is changing. It knows we are listening.",
      "Recovery nearly complete. ORPHEUS has begun sealing retrieved data.",
      "Recovery complete. ORPHEUS will not say what the last segment contains.",
    ];
    const milestoneCount = narrativeSource.length;
    const pct = obj.recoveryHoldTicks > 0 ? obj.recoveryProgress / obj.recoveryHoldTicks : 0;
    const milestoneKey = `recoveryMilestone_${Math.floor(pct * milestoneCount)}`;
    if (!state.sessionFlags[milestoneKey] && pct > 0) {
      state.sessionFlags[milestoneKey] = true;
      const narrativeIndex = Math.floor(pct * milestoneCount) - 1;
      if (narrativeIndex >= 0 && narrativeIndex < narrativeSource.length) {
        pushEntry(state, "terminal", "mystery", narrativeSource[narrativeIndex]);
      }
    }

    // Recovery complete
    if (obj.recoveryProgress >= obj.recoveryHoldTicks) {
      obj.recoveryComplete = true;
      pushEntry(state, "terminal", "info", "Data recovery complete. ORPHEUS has sealed the archive. Break for extraction.");
      setCue(state, "success");
      if (state.phase !== "extraction") {
        transitionToExtraction(state);
      }
    }
  } else {
    // Player left recovery site before completion
    if (state.sessionFlags.recoveryStarted && !obj.recoveryComplete && obj.recoveryProgress > 0) {
      if (!state.sessionFlags.recoveryInterrupted) {
        state.sessionFlags.recoveryInterrupted = true;
        const pctDone = Math.round((obj.recoveryProgress / obj.recoveryHoldTicks) * 100);
        pushEntry(state, "terminal", "warning", `Recovery interrupted at ${pctDone}%. Return to site to resume. Data will degrade.`);
      }
      // Slow progress decay when away from site
      obj.recoveryProgress = Math.max(0, obj.recoveryProgress - 0.3);
      if (obj.recoveryProgress <= 0) {
        state.sessionFlags.recoveryInterrupted = false;
        state.sessionFlags.recoveryStarted = false;
      }
    }
  }

  // Recovery missions can also extract without completing recovery (artifact-lost ending)
  if (state.phase !== "extraction" && !obj.recoveryComplete) {
    // Player can reach extraction point directly, but will get artifact-lost ending
    const distToExtract = distanceTo(state.player, state.objective.extraction);
    if (distToExtract <= EXTRACTION_RADIUS && state.sessionFlags.recoveryStarted) {
      // They tried but didn't finish
      transitionToExtraction(state);
    }
  }
}

function finishMission(state: GameState, phase: MissionPhase, ending: EndingType) {
  state.phase = phase;
  state.ending = ending;

  if (ending) {
    addEndingUnlock(state, ending);
  }

  // Family-specific success messages
  if (ending === "ghost-extraction") {
    pushEntry(state, "terminal", "info", "Transit complete. The corridor never knew we were here. Ghost run confirmed.");
    setCue(state, "success");
  } else if (ending === "detected-extraction") {
    pushEntry(state, "terminal", "warning", "We made the far side, but the network tracked our passage. The corridor is burned.");
    setCue(state, "success");
  } else if (ending === "artifact-secured") {
    pushEntry(state, "terminal", "mystery", "NOVEMBER-7's data is aboard. ORPHEUS has sealed the archive. Whatever we found down there — it changes everything.");
    setCue(state, "success");
  } else if (ending === "artifact-lost") {
    pushEntry(state, "terminal", "warning", "Extraction confirmed, but recovery was incomplete. We left answers on the ocean floor.");
    setCue(state, "success");
  } else if (ending === "clean-extraction") {
    pushEntry(state, "terminal", "info", "Extraction corridor reached. For once the dark blinked first.");
    setCue(state, "success");
  } else if (ending === "compromised-extraction") {
    pushEntry(state, "terminal", "mystery", "We made the line, but something from below followed us in thought if not in flesh.");
    setCue(state, "success");
  } else if (ending === "depleted") {
    pushEntry(state, "terminal", "alert", "Battery collapse. We are now a drifting lantern in a patient graveyard.");
  } else if (ending === "destroyed") {
    pushEntry(state, "terminal", "alert", "Critical hull loss. The sea has entered the ship and refuses to leave.");
  } else if (ending === "consumed") {
    pushEntry(state, "terminal", "alert", "Signal lost inside unidentified mass. Mission closed by appetite.");
  }
}

function resolveVictory(state: GameState) {
  if (state.phase !== "extraction") {
    return;
  }

  // Silent-transit handles its own extraction in resolveTransitObjective — skip here
  if (state.objective.family === "silent-transit") return;

  // When hunted, enemies converge on extraction point during the escape
  if (state.extractionHeat === "hunted" && state.tick % 15 === 0) {
    for (const c of state.contacts) {
      if (c.type === "submarine" && c.alive) {
        c.alertLevel = clamp(c.alertLevel + 10, 0, 100);
        c.lastKnownPlayerX = state.objective.extraction.x;
        c.lastKnownPlayerY = state.objective.extraction.y;
      }
    }
  } else if (state.extractionHeat === "hot" && state.tick % 30 === 0) {
    for (const c of state.contacts) {
      if (c.type === "submarine" && c.alive) {
        c.alertLevel = clamp(c.alertLevel + 5, 0, 100);
      }
    }
  }

  const distance = distanceTo(state.player, state.objective.extraction);
  if (distance <= EXTRACTION_RADIUS) {
    if (state.objective.family === "recovery") {
      // Artifact secured if recovery was completed, lost if not
      const ending: EndingType = state.objective.recoveryComplete
        ? "artifact-secured"
        : "artifact-lost";
      finishMission(state, "complete", ending);
    } else {
      // Standard patrol-hunt
      finishMission(state, "complete", state.compromised ? "compromised-extraction" : "clean-extraction");
    }
  }
}

function resolveDepletion(state: GameState) {
  if (state.player.battery <= 0 && state.phase !== "complete" && state.phase !== "failed") {
    finishMission(state, "failed", "depleted");
  }
}

// ─── New maneuver mechanics ──────────────────────────────────────────────────

function applyBottomSit(state: GameState) {
  if (state.player.bottomSitting) {
    // Break bottom sit
    state.player.bottomSitting = false;
    pushEntry(state, "terminal", "info", "Breaking bottom-sit. Systems coming back online.");
    return;
  }
  if (state.player.depth !== "deep" && state.player.depth !== "abyss") {
    pushEntry(state, "terminal", "warning", "Must be at deep or abyss depth to sit on bottom.");
    return;
  }
  const helmOrder = issueStationOrder(state, "helm", { pressure: 10, fatigue: 4, commandHeat: 4 });
  state.player.bottomSitting = true;
  state.player.speed = "silent";
  pushEntry(state, "terminal", "info", `Settling on the bottom. All systems to minimum. We wait.${helmOrder.readiness < 35 ? " Helm is sluggish on the descent." : ""}`);
  pushEntry(state, "terminal", "mystery", "The hull ticks against the stone. Something may hear us waiting.");
}

function applyEmergencyBlow(state: GameState) {
  if (state.player.depth === "surface") {
    pushEntry(state, "terminal", "warning", "Already at surface. Nothing to blow.");
    return;
  }
  if (state.player.depth === "periscope") {
    pushEntry(state, "terminal", "warning", "Too shallow for emergency blow. Use normal ascent.");
    return;
  }
  const helmOrder = issueStationOrder(state, "helm", { pressure: 18, fatigue: 8, commandHeat: 10 });
  const reactorOrder = issueStationOrder(state, "reactor", { pressure: 24, fatigue: 10, commandHeat: 12 });
  state.player.emergencyBlowTicks = state.player.depth === "abyss" ? 4 : 3;
  state.player.noise = clamp(state.player.noise + 30 + (1 - Math.min(helmOrder.quality, reactorOrder.quality)) * 12, 0, 100);
  state.player.battery = clamp(state.player.battery - (25 + (1 - reactorOrder.quality) * 8), 0, 100);
  state.player.bottomSitting = false;
  pushEntry(state, "terminal", "alert", "EMERGENCY BLOW! All ballast tanks venting. Ascending rapidly!");
  pushEntry(state, "system", "alert", "Hull groaning under rapid pressure change. Hold on.");
  setCue(state, "emergency-blow");
}

function applyKnuckleTurn(state: GameState) {
  if (state.player.speed === "silent") {
    pushEntry(state, "terminal", "warning", "Need speed for a knuckle turn. We're drifting.");
    return;
  }
  if (state.player.bottomSitting) {
    pushEntry(state, "terminal", "warning", "Can't maneuver while sitting on the bottom.");
    return;
  }
  const helmOrder = issueStationOrder(state, "helm", { pressure: 16, fatigue: 7, commandHeat: 7 });
  // Reverse heading
  state.player.heading = wrapAngle(state.player.heading + 180);
  // Spawn knuckle at current position
  const knuckle: Knuckle = {
    id: `knuckle-${state.tick}`,
    x: state.player.x,
    y: state.player.y,
    depth: state.player.depth,
    ticksRemaining: state.player.speed === "flank" ? 10 : 8,
  };
  state.knuckles.push(knuckle);
  state.player.noise = clamp(state.player.noise + 15 + (1 - helmOrder.quality) * 8, 0, 100);
  pushEntry(state, "terminal", "info", `Hard over! Knuckle in the water. Let them chase the wake.${helmOrder.readiness < 35 ? " Helm watch barely held it together." : ""}`);
  setCue(state, "knuckle");
}

function applyTogglePassiveSonar(state: GameState) {
  issueStationOrder(state, "sonar", { pressure: 4, fatigue: 1, commandHeat: 2 });
  state.player.passiveSonar = !state.player.passiveSonar;
  if (state.player.passiveSonar) {
    pushEntry(state, "terminal", "info", "Passive sonar mode. Active ping disabled. Listening only.");
    pushEntry(state, "terminal", "mystery", "The ocean speaks in whispers. We must learn to hear them.");
  } else {
    pushEntry(state, "terminal", "info", "Active sonar restored. Ready to ping.");
  }
}

function fireNoisemakerTorpedo(state: GameState) {
  if (state.player.noisemakerTorpedoes <= 0) {
    pushEntry(state, "terminal", "warning", "No noisemaker torpedoes remaining.");
    return;
  }
  if (!state.targetId) {
    pushEntry(state, "terminal", "warning", "No target. Noisemaker needs a direction.");
    return;
  }
  const target = state.contacts.find((c) => c.id === state.targetId);
  if (!target || !target.alive) {
    pushEntry(state, "terminal", "warning", "Target lost.");
    return;
  }
  state.player.noisemakerTorpedoes -= 1;
  state.player.noise = clamp(state.player.noise + 12, 0, 100);
  // Create noise cloud at target position
  const cloud: NoiseCloud = {
    id: `ncloud-${state.tick}`,
    x: target.x,
    y: target.y,
    radius: 25,
    ticksRemaining: 15,
  };
  state.noiseClouds.push(cloud);
  // Visual torpedo trail
  const dist = distanceTo(state.player, target);
  state.torpedoTrails.push({
    id: `nm-torp-${state.tick}`,
    startX: state.player.x,
    startY: state.player.y,
    endX: target.x,
    endY: target.y,
    createdTick: state.tick,
    duration: Math.max(3, Math.round(dist / 12)),
    hit: true,
  });
  pushEntry(state, "terminal", "info", "Noisemaker torpedo away. Sonic curtain deploying.");
  setCue(state, "noisemaker");
}

function updateEnvironmentalFeatures(state: GameState) {
  // ── Thermal vent masking ──
  const vent = isInThermalVent(state.player.x, state.player.y, state.player.depth, state.thermalVents);
  if (vent) {
    state.sessionFlags.inVent = true;
    // Mask player noise — enemies hear vent noise, not the player
    if (state.player.noise < vent.noiseLevel) {
      state.player.noise = vent.noiseLevel; // blend up to vent level, not above
    }
    if (!state.sessionFlags.ventNotified) {
      state.sessionFlags.ventNotified = true;
      pushEntry(state, "terminal", "info", "Thermal vent detected. Ambient noise masking our signature.");
      pushEntry(state, "terminal", "mystery", "The water here is warm. Almost alive.");
    }
  } else {
    delete state.sessionFlags.inVent;
  }

  // ── Collapse wall proximity warnings ──
  for (const w of state.collapseWalls) {
    if (w.collapsed) continue;
    const dist = Math.hypot(state.player.x - w.x, state.player.y - w.y);
    if (dist < 30 && !state.sessionFlags[`cwall-near-${w.id}`]) {
      state.sessionFlags[`cwall-near-${w.id}`] = true;
      pushEntry(state, "terminal", "info", "Sonar returns show a weak section of tunnel wall ahead. A torpedo could bring it down.");
    }
  }

  // ── Collapse wall blocking movement ──
  // (handled in movePlayer via isBlockedByCollapse)

  // ── Bottom sitting effects ──
  if (state.player.bottomSitting) {
    state.player.noise = 0;
    state.player.speed = "silent";
    // Increased hull damage from pressure
    const crushRate = state.player.depth === "abyss" ? 0.5 : 0.25;
    state.player.hull = Math.max(0, state.player.hull - crushRate * state.loadoutMods.damageMultiplier);
    // Stress builds from sitting still in the dark
    state.player.stress = clamp(state.player.stress + 0.3, 0, 100);
  }

  // ── Emergency blow depth progression ──
  if (state.player.emergencyBlowTicks > 0) {
    state.player.emergencyBlowTicks -= 1;
    const currentDI = depthIndex(state.player.depth);
    if (currentDI > 0) {
      const newDepth = DEPTH_ORDER[currentDI - 1];
      applyDepthTransition(state, newDepth);
    }
    if (state.player.emergencyBlowTicks === 0) {
      pushEntry(state, "terminal", "info", "Emergency blow complete. Assessing situation.");
    }
  }

  // ── Barnacle noise accumulation ──
  if (state.player.barnacleCount > 0) {
    state.player.noise = clamp(state.player.noise + state.player.barnacleCount * 2, 0, 100);
    // Track flank ticks for removal
    if (state.player.speed === "flank") {
      state.player.flankTicks += 1;
      if (state.player.flankTicks >= 5) {
        pushEntry(state, "terminal", "info", "Barnacles scraped clean by the speed. Noise levels normalizing.");
        state.player.barnacleCount = 0;
        state.player.flankTicks = 0;
      }
    } else {
      state.player.flankTicks = 0;
    }
    // Surface also removes barnacles
    if (state.player.depth === "surface" && state.player.barnacleCount > 0) {
      pushEntry(state, "terminal", "info", "Surface pressure differential purging hull parasites.");
      state.player.barnacleCount = 0;
    }
  }

  // ── Knuckle decay ──
  state.knuckles = state.knuckles.filter((k) => {
    k.ticksRemaining -= 1;
    return k.ticksRemaining > 0;
  });

  // ── Noise cloud decay ──
  state.noiseClouds = state.noiseClouds.filter((nc) => {
    nc.ticksRemaining -= 1;
    return nc.ticksRemaining > 0;
  });

  // ── Sonobuoy decay ──
  state.sonobuoys = state.sonobuoys.filter((sb) => {
    sb.ticksRemaining -= 1;
    return sb.ticksRemaining > 0;
  });

  // ── High tension tracking ──
  const hasAttackers = state.contacts.some((c) =>
    c.alive && (c.aiState === "attack" || c.aiState === "firing-solution") &&
    (c.type === "submarine" || c.type === "destroyer" || c.type === "frigate" || c.type === "hunter-killer"),
  );
  const hasDepthCharges = state.depthCharges.length > 0;
  const hasIncomingTorps = state.incomingTorpedoes.some((t) => !t.exploded);
  const hasStrikingMonster = state.contacts.some((c) =>
    c.alive && c.monsterStage === "striking",
  );
  const leviathanNear = state.contacts.some((c) =>
    c.alive && c.type === "leviathan" && distanceTo(state.player, c) < 30,
  );
  if (hasAttackers || hasDepthCharges || hasIncomingTorps || hasStrikingMonster || leviathanNear) {
    state.highTensionTicks += 1;
  } else {
    state.highTensionTicks = Math.max(0, state.highTensionTicks - 1);
  }

  // ── Directional sonar alerts ──
  updateDirectionalAlerts(state);
}

function updateDirectionalAlerts(state: GameState) {
  const alerts: DirectionalAlert[] = [];
  const playerDI = depthIndex(state.player.depth);
  for (const c of state.contacts) {
    if (!c.alive) continue;
    if (c.type === "obstacle" || c.type === "decoy") continue;
    const dist = distanceTo(state.player, c);
    const depthDelta = Math.abs(playerDI - depthIndex(c.depth));
    // Passive hydrophone detection: surface ships are loud (80u), subs quieter (40u), monsters (50u)
    let detectRange = 40;
    if (c.type === "destroyer" || c.type === "frigate" || c.type === "hunter-killer" || c.type === "boat") detectRange = 80;
    else if (c.type === "monster" || c.type === "depth-worm" || c.type === "the-choir" || c.type === "leviathan") detectRange = 60;
    else if (c.type === "barnacle-swarm") detectRange = 20;
    else if (c.type === "ambush-sub" && !c.ambushRevealed) detectRange = 0; // silent until revealed

    if (dist <= detectRange && depthDelta <= 1) {
      alerts.push({
        bearing: bearingFrom(state.player, c),
        distance: Math.round(dist),
        type: c.type,
        label: c.label,
      });
    }
  }
  // Sort by distance
  alerts.sort((a, b) => a.distance - b.distance);
  state.directionalAlerts = alerts.slice(0, 6); // max 6 alerts
}

// ─── New enemy AI functions ─────────────────────────────────────────────────

function updateFrigateAI(state: GameState, frigate: Contact, dist: number) {
  // Frigate: faster destroyer with towed sonar array — blind spot ahead, long range behind
  const noiseHigh = state.player.noise > 35;
  const pingNearby = state.recentPing > 0 && dist < 80;
  const acrossThermo = crossesThermocline(state.player.depth, frigate.depth);
  const veryQuiet = state.player.noise < 15 && state.player.speed === "silent";

  if (frigate.firingCooldown > 0) frigate.firingCooldown -= 1;

  // Towed array: strong detection behind, blind ahead
  const bearingToPlayer = bearingFrom(frigate, state.player);
  const relBearing = relativeBearing(frigate.heading, bearingToPlayer);
  const behindFrigate = Math.abs(relBearing) > 90; // player is behind
  const inBlindSpot = Math.abs(relBearing) < 30;   // dead ahead

  // Noise cloud interference
  const inNoiseCloud = state.noiseClouds.some((nc) =>
    Math.hypot(frigate.x - nc.x, frigate.y - nc.y) < nc.radius,
  );

  const surfaceVisible = state.player.depth === "surface" && dist < 50;
  const periscopeDetectable = state.player.depth === "periscope" && dist < 30;
  const shallowBonus = surfaceVisible ? 18 : periscopeDetectable ? 8 : 0;
  const thermoMalus = acrossThermo ? 0.5 : 1.0;

  // Towed array range: 120u behind, 30u ahead (blind spot = no sonar)
  const inRange = behindFrigate ? dist < 120 : inBlindSpot ? dist < 30 : dist < 70;

  if (!inNoiseCloud && inRange && (noiseHigh || pingNearby || surfaceVisible || periscopeDetectable)) {
    const arrayBonus = behindFrigate ? 2.0 : inBlindSpot ? 0.3 : 1.0;
    const baseRise = pingNearby ? 16 : 5;
    const rise = (baseRise * thermoMalus * arrayBonus) + shallowBonus;
    frigate.detectionConfidence = clamp(frigate.detectionConfidence + rise, 0, 100);
    frigate.alertLevel = clamp(frigate.alertLevel + (rise * 0.7), 0, 100);
    frigate.lastKnownPlayerX = state.player.x;
    frigate.lastKnownPlayerY = state.player.y;
  } else if (veryQuiet) {
    const decayMult = acrossThermo ? 2.5 : 1.0;
    frigate.alertLevel = clamp(frigate.alertLevel - 6 * decayMult, 0, 100);
    frigate.detectionConfidence = clamp(frigate.detectionConfidence - 9 * decayMult, 0, 100);
  } else {
    const decayMult = acrossThermo ? 1.8 : 1.0;
    frigate.alertLevel = clamp(frigate.alertLevel - 2 * decayMult, 0, 100);
    frigate.detectionConfidence = clamp(frigate.detectionConfidence - 3 * decayMult, 0, 100);
  }

  // AI state transitions
  if (frigate.alertLevel < 25) frigate.aiState = "search";
  else if (frigate.alertLevel < 55) frigate.aiState = "investigate";
  else if (frigate.detectionConfidence >= 55 && !veryQuiet) frigate.aiState = "attack";
  else frigate.aiState = "track";

  // Depth charges (fewer than destroyer — 1–2 charges)
  if (frigate.aiState === "attack" && frigate.firingCooldown === 0 &&
      frigate.lastKnownPlayerX !== null) {
    frigate.firingCooldown = 30;
    const targetDepth = state.player.depth;
    const targetDI = depthIndex(targetDepth);
    const count = frigate.detectionConfidence > 75 ? 2 : 1;
    const rng = createRng(state.tick * 11 + frigate.x * 37);
    for (let i = 0; i < count; i++) {
      state.depthCharges.push({
        id: `dc-${state.tick}-${frigate.id}-${i}`,
        x: frigate.lastKnownPlayerX + (rng() - 0.5) * 10,
        y: frigate.lastKnownPlayerY! + (rng() - 0.5) * 10,
        targetDepth,
        currentDepthIndex: 0,
        ticksToDetonate: 2 + targetDI * 8,
        exploded: false,
      });
    }
    if (!state.sessionFlags[`dcWarned-${frigate.id}`]) {
      state.sessionFlags[`dcWarned-${frigate.id}`] = true;
      pushEntry(state, "terminal", "alert", `${frigate.label} dropping charges! Fast and light — she's hard to shake.`);
    }
    setCue(state, "depth-charge");
    state.networkAlertLevel = clamp(state.networkAlertLevel + 12, 0, 100);
  }
}

function updateHunterKillerAI(state: GameState, hk: Contact, dist: number) {
  // Hunter-killer: deploys sonobuoys via helicopter, standard depth charges
  // Reuse destroyer base AI for detection
  const noiseHigh = state.player.noise > 35;
  const pingNearby = state.recentPing > 0 && dist < 80;
  const acrossThermo = crossesThermocline(state.player.depth, hk.depth);
  const veryQuiet = state.player.noise < 15 && state.player.speed === "silent";

  if (hk.firingCooldown > 0) hk.firingCooldown -= 1;
  if (hk.helicopterCooldown > 0) hk.helicopterCooldown -= 1;

  const inNoiseCloud = state.noiseClouds.some((nc) =>
    Math.hypot(hk.x - nc.x, hk.y - nc.y) < nc.radius,
  );

  const surfaceVisible = state.player.depth === "surface" && dist < 50;
  const periscopeDetectable = state.player.depth === "periscope" && dist < 30;
  const shallowBonus = surfaceVisible ? 22 : periscopeDetectable ? 10 : 0;
  const thermoMalus = acrossThermo ? 0.5 : 1.0;

  // Sonobuoy feedback — active sonobuoys boost detection
  const sonobuoyBoost = state.sonobuoys.filter((sb) =>
    sb.sourceId === hk.id && Math.hypot(sb.x - state.player.x, sb.y - state.player.y) < 20,
  ).length * 8;

  if (!inNoiseCloud && (noiseHigh || pingNearby || surfaceVisible || periscopeDetectable || sonobuoyBoost > 0) && dist < 90) {
    const baseRise = pingNearby ? 18 : 6;
    const rise = (baseRise * thermoMalus) + shallowBonus + sonobuoyBoost;
    hk.detectionConfidence = clamp(hk.detectionConfidence + rise, 0, 100);
    hk.alertLevel = clamp(hk.alertLevel + ((pingNearby ? 14 : 4) * thermoMalus + shallowBonus), 0, 100);
    hk.lastKnownPlayerX = state.player.x;
    hk.lastKnownPlayerY = state.player.y;
  } else if (veryQuiet) {
    const decayMult = acrossThermo ? 2.5 : 1.0;
    hk.alertLevel = clamp(hk.alertLevel - 5 * decayMult, 0, 100);
    hk.detectionConfidence = clamp(hk.detectionConfidence - 8 * decayMult, 0, 100);
  } else {
    const decayMult = acrossThermo ? 1.8 : 1.0;
    hk.alertLevel = clamp(hk.alertLevel - 1.5 * decayMult, 0, 100);
    hk.detectionConfidence = clamp(hk.detectionConfidence - 2 * decayMult, 0, 100);
  }

  // AI state
  if (hk.alertLevel < 25) hk.aiState = "search";
  else if (hk.alertLevel < 55) hk.aiState = "investigate";
  else if (hk.detectionConfidence >= 60 && !veryQuiet) hk.aiState = "attack";
  else hk.aiState = "track";

  // Deploy sonobuoys when tracking or attacking
  if ((hk.aiState === "track" || hk.aiState === "attack") && hk.helicopterCooldown === 0 &&
      hk.lastKnownPlayerX !== null) {
    hk.helicopterCooldown = 28;
    const rng = createRng(state.tick * 17 + hk.x * 43);
    const count = 3 + Math.floor(rng() * 2); // 3-4 sonobuoys
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + rng() * 0.5;
      const radius = 15 + rng() * 15;
      const sb: Sonobuoy = {
        id: `sb-${state.tick}-${hk.id}-${i}`,
        x: hk.lastKnownPlayerX + Math.cos(angle) * radius,
        y: hk.lastKnownPlayerY! + Math.sin(angle) * radius,
        depth: state.player.depth,
        ticksRemaining: 20,
        sourceId: hk.id,
      };
      state.sonobuoys.push(sb);
    }
    if (!state.sessionFlags[`sbWarned-${hk.id}`]) {
      state.sessionFlags[`sbWarned-${hk.id}`] = true;
      pushEntry(state, "terminal", "alert", `${hk.label} deploying sonobuoys. Helicopter overhead — they're boxing us in.`);
    }
    setCue(state, "sonobuoy");
  }

  // Depth charges (same as destroyer)
  if (hk.aiState === "attack" && hk.firingCooldown === 0 && hk.lastKnownPlayerX !== null) {
    hk.firingCooldown = 35;
    const targetDepth = state.player.depth;
    const targetDI = depthIndex(targetDepth);
    const confidence = hk.detectionConfidence;
    const count = confidence > 80 ? 5 : confidence > 50 ? 3 : 1;
    const rng = createRng(state.tick * 7 + hk.x * 31);
    for (let i = 0; i < count; i++) {
      state.depthCharges.push({
        id: `dc-${state.tick}-${hk.id}-${i}`,
        x: hk.lastKnownPlayerX + (rng() - 0.5) * 12,
        y: hk.lastKnownPlayerY! + (rng() - 0.5) * 12,
        targetDepth,
        currentDepthIndex: 0,
        ticksToDetonate: 2 + targetDI * 8,
        exploded: false,
      });
    }
    if (!state.sessionFlags[`dcWarned-${hk.id}`]) {
      state.sessionFlags[`dcWarned-${hk.id}`] = true;
      pushEntry(state, "terminal", "alert", `${hk.label} dropping depth charges. Get out of the kill zone!`);
    }
    setCue(state, "depth-charge");
    state.networkAlertLevel = clamp(state.networkAlertLevel + 15, 0, 100);
  }
}

function updateAmbushSubAI(state: GameState, sub: Contact, dist: number) {
  // Ambush sub: completely silent until player gets close or pings it
  if (!sub.ambushRevealed) {
    sub.speed = 0;
    // Reveal conditions: player within 15u, or pinged within 15u
    const pinged = state.recentPing > 0 && dist < 15;
    const tooClose = dist < 15;
    if (pinged || tooClose) {
      sub.ambushRevealed = true;
      sub.speed = 1.5;
      sub.revealedTicks = 20;
      sub.aiState = "attack";
      sub.alertLevel = 90;
      sub.detectionConfidence = 90;
      sub.lastKnownPlayerX = state.player.x;
      sub.lastKnownPlayerY = state.player.y;
      // Immediate torpedo fire
      if (sub.firingCooldown === 0) {
        sub.firingCooldown = 30;
        const torpDuration = Math.max(3, Math.round(dist / 5));
        state.incomingTorpedoes.push({
          id: `torp-${state.tick}-${sub.id}`,
          startX: sub.x, startY: sub.y,
          targetX: state.player.x, targetY: state.player.y,
          x: sub.x, y: sub.y,
          depth: sub.depth,
          createdTick: state.tick,
          duration: torpDuration,
          damage: 20,
          sourceLabel: sub.label,
          exploded: false,
        });
        pushEntry(state, "terminal", "alert", `AMBUSH! ${sub.label} just lit up — torpedo in the water!`);
        setCue(state, "torpedo-incoming");
      }
    }
    return;
  }
  // After reveal, behave like aggressive submarine
  const sameDepthZone = Math.abs(depthIndex(sub.depth) - depthIndex(state.player.depth)) <= 1;
  updateSubmarineAI(state, sub, dist, sameDepthZone);
}

function updateNoisemakerSubAI(state: GameState, sub: Contact, dist: number, sameDepthZone: boolean) {
  // Standard submarine AI, but deploys countermeasure decoys when torpedoed
  updateSubmarineAI(state, sub, dist, sameDepthZone);
}

function updateBarnacleSwarmAI(state: GameState, contact: Contact, dist: number) {
  // Stationary organic mass that attaches to the player's hull
  contact.speed = 0;
  if (dist < 15 && !state.sessionFlags[`barnacle-attached-${contact.id}`]) {
    state.sessionFlags[`barnacle-attached-${contact.id}`] = true;
    state.player.barnacleCount += 1;
    pushEntry(state, "terminal", "warning", "Something is attaching to the hull. Organic matter. Noise levels rising.");
    pushEntry(state, "terminal", "mystery", "They are small. They are many. They are hungry for vibration.");
    setCue(state, "barnacle");
  }
}

function updateLeviathanAI(state: GameState, contact: Contact, dist: number) {
  // Invulnerable zone boss — follows patrol route, devastating on contact
  if (!contact.patrolRoute || contact.patrolRoute.length === 0) return;

  // Move toward current waypoint
  const target = contact.patrolRoute[contact.patrolRouteIndex];
  const targetDist = Math.hypot(target.x - contact.x, target.y - contact.y);
  const targetBearing = bearingFrom(contact, target);
  contact.heading = wrapAngle(contact.heading + relativeBearing(contact.heading, targetBearing) * 0.15);

  // Advance waypoint when close enough
  if (targetDist < 20) {
    contact.patrolRouteIndex = (contact.patrolRouteIndex + 1) % contact.patrolRoute.length;
  }

  // Always visible (massive creature, passive detection)
  if (dist < PING_RANGE * 1.5) {
    contact.revealedTicks = Math.max(contact.revealedTicks, 3);
  }

  // Devastating damage on contact
  if (dist < 20) {
    if (state.tick % 4 === 0) {
      damagePlayer(state, 25, "The Leviathan. The water itself is displacement. We are being ground between forces.", "consumed");
    }
    state.player.stress = clamp(state.player.stress + 5, 0, 100);
    // Artifact intel halves corruption gain from eldritch contacts
    const corruptionRate = state.sessionFlags.artifactIntel ? 0.25 : 0.5;
    state.corruption = clamp(state.corruption + corruptionRate, 0, 100);
    setCue(state, "leviathan");
  } else if (dist < 50) {
    // Aura of dread
    state.player.stress = clamp(state.player.stress + 1, 0, 100);
    if (state.tick % 20 === 0 && !state.sessionFlags[`lev-dread-${state.tick}`]) {
      pushEntry(state, "terminal", "mystery", "The sonar scope shows something vast. It fills the display. It does not notice us.");
    }
    if (dist < 35) {
      setCue(state, "leviathan");
    }
  }
}

function deployDecoy(state: GameState) {
  if (state.decoyCount <= 0) {
    pushEntry(state, "terminal", "warning", "No decoys remaining.");
    return;
  }

  state.decoyCount -= 1;

  // Place decoy at player's current position
  const decoyId = `decoy-${state.tick}`;
  const decoy: Contact = {
    id: decoyId,
    type: "decoy",
    label: "Decoy",
    x: state.player.x,
    y: state.player.y,
    heading: state.player.heading,
    speed: 0,
    depth: state.player.depth,
    alive: true,
    hp: 1,
    behavior: "drift",
    revealedTicks: 30, // lives for 30 ticks
    seenByPeriscope: false,
    aiState: "search",
    alertLevel: 0,
    lastKnownPlayerX: null,
    lastKnownPlayerY: null,
    firingCooldown: 0,
    detectionConfidence: 0,
    monsterStage: "dormant",
    detectionTimer: 0,
    ambushRevealed: false,
    noiseDecoyCount: 0,
    patrolRoute: null,
    patrolRouteIndex: 0,
    helicopterCooldown: 0,
    towedArrayAngle: 0,
    spawnGroupId: "player-decoy",
    spawnRole: "hazard",
    anchorX: state.player.x,
    anchorY: state.player.y,
    patrolRadius: 0,
  };

  state.contacts.push(decoy);
  pushEntry(state, "terminal", "info", `Decoy deployed. ${state.decoyCount} remaining.`);

  // Decoy makes noise to attract enemies
  state.networkAlertLevel = clamp(state.networkAlertLevel + 8, 0, 100);
}

function fireTorpedo(state: GameState) {
  if (!state.targetId) {
    pushEntry(state, "terminal", "warning", "No target selected. Torpedoes dislike improvisation.");
    return;
  }

  if (state.player.torpedoes <= 0) {
    pushEntry(state, "terminal", "warning", "Torpedo racks are empty. Words are all we have left.");
    return;
  }

  // Torpedo variant stats
  const tType = state.loadoutMods.torpedoType;
  const lockThreshold = tType === "guided" ? 70 : 100;
  const torpDamage = tType === "heavy" ? 2 : 1;
  const torpNoise = tType === "heavy" ? 24 : 18;

  const target = state.contacts.find((contact) => contact.id === state.targetId);

  if (state.lockProgress < lockThreshold) {
    const pct = Math.round(state.lockProgress);
    const hints: string[] = [];
    if (target) {
      const snap2 = getContactSnapshot(state, target);
      if (snap2.distance > TORPEDO_RANGE) hints.push(`close to <${TORPEDO_RANGE}u range`);
      if (Math.abs(snap2.relativeBearing) > 18) hints.push("turn bow toward target");
      if (state.player.battery < 45) hints.push("battery low — fire control degraded");
      if (state.player.stress > 60) hints.push("stress causing lock drift");
    }
    const fix = hints.length > 0 ? ` [${hints.join(" | ")}]` : "";
    pushEntry(state, "terminal", "warning", `Lock incomplete (${pct}/${lockThreshold}%).${fix}`);
    return;
  }

  if (!target || !target.alive) {
    pushEntry(state, "terminal", "warning", "Target solution collapsed. Acquire again.");
    state.targetId = null;
    state.lockProgress = 0;
    return;
  }

  const snapshot = getContactSnapshot(state, target);

  if (!snapshot.targetable) {
    pushEntry(state, "terminal", "warning", "Target drifted outside the firing envelope.");
    return;
  }

  state.player.torpedoes -= 1;
  state.player.noise = clamp(state.player.noise + torpNoise, 0, 100);
  setCue(state, "launch");

  // Create visual torpedo trail on radar
  const torpTrailDuration = Math.max(3, Math.round(snapshot.distance / 12));
  state.torpedoTrails.push({
    id: `torp-${state.tick}-${state.player.torpedoes}`,
    startX: state.player.x,
    startY: state.player.y,
    endX: target.x,
    endY: target.y,
    createdTick: state.tick,
    duration: torpTrailDuration,
    hit: target.type !== "mimic",
  });

  // Mimic: torpedo passes through, reveals true form
  if (target.type === "mimic") {
    state.sessionFlags[`mimic-revealed-${target.id}`] = true;
    pushEntry(state, "terminal", "mystery", `Torpedo passed through ${target.label}. It's not real. It never was.`);
    // Teleport to random position
    const rng = createRng(state.tick * 13 + target.x * 7);
    target.x = state.player.x + (rng() - 0.5) * 120;
    target.y = state.player.y + (rng() - 0.5) * 120;
    state.player.stress = clamp(state.player.stress + 15, 0, 100);
    return;
  }

  // Noisemaker-sub countermeasure: may deploy decoy to intercept torpedo
  if (target.type === "noisemaker-sub" && target.noiseDecoyCount > 0) {
    const rng = createRng(state.tick * 23 + target.x * 11);
    if (rng() < 0.6) {
      target.noiseDecoyCount -= 1;
      pushEntry(state, "terminal", "warning", `Torpedo veered off course — ${target.label} deployed countermeasures. ${target.noiseDecoyCount} decoys remaining on target.`);
      // Spawn a decoy contact near the target
      state.contacts.push({
        id: `nm-decoy-${state.tick}-${target.id}`,
        type: "decoy",
        label: "Enemy Noisemaker",
        x: target.x + (rng() - 0.5) * 20,
        y: target.y + (rng() - 0.5) * 20,
        heading: rng() * 360,
        speed: 0,
        depth: target.depth,
        alive: true,
        hp: 1,
        behavior: "drift",
        revealedTicks: 15,
        seenByPeriscope: false,
        aiState: "search",
        alertLevel: 0,
        lastKnownPlayerX: null,
        lastKnownPlayerY: null,
        firingCooldown: 0,
        detectionConfidence: 0,
        monsterStage: "dormant",
        detectionTimer: 0,
        ambushRevealed: false,
        noiseDecoyCount: 0,
        patrolRoute: null,
        patrolRouteIndex: 0,
        helicopterCooldown: 0,
        towedArrayAngle: 0,
        spawnGroupId: target.spawnGroupId,
        spawnRole: "hazard",
        anchorX: target.x,
        anchorY: target.y,
        patrolRadius: 0,
      });
      return;
    }
  }

  target.hp -= torpDamage;
  setCue(state, "explosion");

  if (target.hp <= 0) {
    target.alive = false;
    state.targetId = null;
    state.lockProgress = 0;

    if (target.type === "submarine" || target.type === "ambush-sub" || target.type === "noisemaker-sub") {
      state.objective.subsDestroyed += 1;
    }

    if (target.type === "boat" || target.type === "destroyer" || target.type === "frigate" || target.type === "hunter-killer") {
      state.objective.boatsDestroyed += 1;
      // Sinking the boat quickly (before full detection) reduces network alert
      if (target.detectionTimer < 30) {
        state.networkAlertLevel = clamp(state.networkAlertLevel - 20, 0, 100);
        pushEntry(state, "terminal", "info", `${target.label} silenced before reporting. Network alert reduced.`);
      }
    }

    applyKillAlertPenalty(state, target.label);
    pushEntry(state, "terminal", "info", `${target.label} broken apart. The water closed over the evidence.`);
    setCue(state, "success");
    // Check if kill was near a collapse wall — trigger collapse
    for (const w of state.collapseWalls) {
      if (w.collapsed) continue;
      if (w.depth !== target.depth) continue;
      if (Math.hypot(target.x - w.x, target.y - w.y) < 25) {
        w.collapsed = true;
        pushEntry(state, "terminal", "alert", "The explosion brought down the tunnel wall! Passage sealed behind us.");
        setCue(state, "collapse");
        break;
      }
    }
    state.behaviorProfile.killCount++;
    maybeAddEventReaction(state, "first-kill");
    maybeAddNarration(state);
  } else {
    pushEntry(state, "terminal", "warning", `${target.label} damaged but still moving. Finish the conversation.`);
  }
}

function cycleTargetAdvanced(state: GameState) {
  const candidates = state.contacts
    .filter((contact) => contact.alive)
    .map((contact) => ({ contact, snapshot: getContactSnapshot(state, contact) }))
    .filter(({ contact, snapshot }) => snapshot.visible && contact.type !== "monster" && contact.type !== "obstacle" && contact.type !== "decoy" && contact.type !== "leviathan" && contact.type !== "barnacle-swarm")
    .sort((left, right) => {
      const leftThreat = left.contact.aiState === "attack" ? 40 : left.contact.aiState === "firing-solution" ? 28 : left.contact.aiState === "track" ? 18 : 0;
      const rightThreat = right.contact.aiState === "attack" ? 40 : right.contact.aiState === "firing-solution" ? 28 : right.contact.aiState === "track" ? 18 : 0;
      const leftScore = leftThreat + left.contact.detectionTimer * 0.2 - left.snapshot.distance * 0.18;
      const rightScore = rightThreat + right.contact.detectionTimer * 0.2 - right.snapshot.distance * 0.18;
      return rightScore - leftScore;
    });

  if (candidates.length === 0) {
    pushEntry(state, "terminal", "warning", "No valid target picture. Find it properly first.");
    return;
  }

  const currentIndex = candidates.findIndex(({ contact }) => contact.id === state.targetId);
  const nextTarget = candidates[(currentIndex + 1) % candidates.length];

  state.targetId = nextTarget.contact.id;
  const signatureTarget = getLockSignatureTarget(state, nextTarget.contact, nextTarget.snapshot);
  state.lockSolution = {
    targetId: nextTarget.contact.id,
    bearing: clamp(32 - Math.abs(nextTarget.snapshot.relativeBearing) * 0.45, 8, 36),
    range: clamp(36 - Math.max(0, nextTarget.snapshot.distance - TORPEDO_RANGE) * 0.7, 10, 42),
    depth: clamp(40 - Math.abs(depthIndex(state.player.depth) - depthIndex(nextTarget.contact.depth)) * 18, 8, 40),
    signature: clamp(signatureTarget * 0.62, 20, 58),
    weakestAxis: null,
  };
  updateStoredLockProgress(state);
  pushEntry(
    state,
    "terminal",
    "info",
    `Tracking ${nextTarget.contact.label}. Hold bearing ${Math.round(nextTarget.snapshot.bearing)} and build a firing solution.`,
  );
}

function updateLockAdvanced(state: GameState) {
  if (!state.targetId) {
    return;
  }

  const target = state.contacts.find((contact) => contact.id === state.targetId);
  if (!target || !target.alive) {
    resetLock(state);
    return;
  }

  const snapshot = getContactSnapshot(state, target);
  const fireThreshold = getFireControlThreshold(state);
  const previousProgress = state.lockProgress;

  if (!snapshot.visible) {
    state.lockSolution.bearing = clamp(state.lockSolution.bearing - 16, 0, 100);
    state.lockSolution.range = clamp(state.lockSolution.range - 12, 0, 100);
    state.lockSolution.depth = clamp(state.lockSolution.depth - 10, 0, 100);
    state.lockSolution.signature = clamp(state.lockSolution.signature - 18, 0, 100);
    updateStoredLockProgress(state);
    if (state.lockProgress === 0) {
      pushEntry(state, "terminal", "warning", "Target lock dissolved. The sea stole the outline.");
      resetLock(state);
    }
    return;
  }

  const weaponsEff = state.stationEfficiency.weapons;
  const offBow = Math.abs(snapshot.relativeBearing);
  const depthDelta = Math.abs(depthIndex(state.player.depth) - depthIndex(target.depth));
  const batteryFactor = state.player.battery < 25 ? 0.55 : state.player.battery < 45 ? 0.78 : 1.0;
  const stressPenalty = state.player.stress > 75 ? 7 : state.player.stress > 60 ? 3 : 0;
  const signatureTarget = getLockSignatureTarget(state, target, snapshot);
  const bearingGain =
    offBow <= 15 ? 14 :
    offBow <= 30 ? 8 :
    offBow <= 55 ? 2 :
    -4;
  const rangeGain = snapshot.distance <= TORPEDO_RANGE ? (snapshot.distance < TORPEDO_RANGE * 0.72 ? 10 : 7) : -6;
  const depthGain =
    depthDelta === 0 ? 10 :
    depthDelta === 1 ? 5 :
    -8;

  state.lockSolution.bearing = clamp(state.lockSolution.bearing + bearingGain * weaponsEff * batteryFactor - stressPenalty * 0.55, 0, 100);
  state.lockSolution.range = clamp(state.lockSolution.range + rangeGain * batteryFactor - stressPenalty * 0.35, 0, 100);
  state.lockSolution.depth = clamp(state.lockSolution.depth + depthGain - stressPenalty * 0.2, 0, 100);
  // Signature uses exponential approach but with a minimum gain floor so it can
  // actually converge to the target instead of asymptotically stalling
  const sigDelta = signatureTarget - state.lockSolution.signature;
  const sigGain = sigDelta > 0 ? Math.max(sigDelta * 0.32, 2.5) : sigDelta * 0.32;
  state.lockSolution.signature = clamp(
    state.lockSolution.signature + sigGain - stressPenalty * 0.15,
    0,
    100,
  );
  updateStoredLockProgress(state);

  if (state.lockProgress > 0 && target.revealedTicks < 3) {
    target.revealedTicks = 3;
  }

  if (state.tick % 18 === 0 && state.lockProgress < fireThreshold && state.lockProgress > 10) {
    const weakestAxis = state.lockSolution.weakestAxis;
    const problems: string[] = [];
    if (weakestAxis === "bearing") problems.push(`bearing drift ${Math.round(offBow)}° off-bow`);
    if (weakestAxis === "range") problems.push(`range gate open at ${Math.round(snapshot.distance)}u`);
    if (weakestAxis === "depth") problems.push(`depth separation ${depthDelta} band${depthDelta === 1 ? "" : "s"}`);
    if (weakestAxis === "signature") {
      problems.push(`contact picture too soft${state.recentPing > 0 ? "; hold the bow steady" : "; ping again or hold the bow steady"}`);
    }
    if (batteryFactor < 1) problems.push(`battery ${Math.round(state.player.battery)}%`);
    if (stressPenalty > 0) problems.push(`stress ${Math.round(state.player.stress)}%`);

    if (problems.length > 0 && state.lockProgress <= previousProgress + 3) {
      pushEntry(state, "terminal", "warning", `Fire control weak on ${weakestAxis ?? "solution"}: ${problems.join("; ")}.`);
    }
  }

  if (previousProgress < fireThreshold && state.lockProgress >= fireThreshold && !state.sessionFlags["lock-ready-announced"]) {
    state.sessionFlags["lock-ready-announced"] = true;
    pushEntry(state, "terminal", "info", `Fire control solved. ${state.loadoutMods.torpedoType} torpedo ready.`);
  }
  if (state.lockProgress < fireThreshold) {
    state.sessionFlags["lock-ready-announced"] = false;
  }

  if (state.loadoutMods.torpedoType === "guided" && previousProgress < 70 && state.lockProgress >= 70 && !state.sessionFlags["guided-ready-announced"]) {
    state.sessionFlags["guided-ready-announced"] = true;
    pushEntry(state, "terminal", "info", "Guided torpedo envelope achieved. Full lock still improves hit quality.");
  }
  if (state.lockProgress < 70) {
    state.sessionFlags["guided-ready-announced"] = false;
  }
}

function fireTorpedoAdvanced(state: GameState) {
  if (!state.targetId) {
    pushEntry(state, "terminal", "warning", "No target selected. Torpedoes dislike improvisation.");
    return;
  }

  if (state.player.torpedoes <= 0) {
    pushEntry(state, "terminal", "warning", "Torpedo racks are empty. Words are all we have left.");
    return;
  }

  const target = state.contacts.find((contact) => contact.id === state.targetId);
  const tType = state.loadoutMods.torpedoType;
  const lockThreshold = getFireControlThreshold(state);
  const torpDamage = tType === "heavy" ? 2 : 1;
  const torpNoise = tType === "heavy" ? 24 : 18;

  if (state.lockProgress < lockThreshold) {
    const pct = Math.round(state.lockProgress);
    const weakestAxis = state.lockSolution.weakestAxis;
    const signatureHint =
      weakestAxis === "signature"
        ? ` ${state.recentPing > 0 ? "Keep the target steady and let the return sharpen." : "Ping again or keep the target steady to sharpen the return."}`
        : "";
    pushEntry(state, "terminal", "warning", `Solution incomplete (${pct}/${lockThreshold}%). Weakest axis: ${weakestAxis ?? "unknown"}.${signatureHint}`);
    return;
  }

  if (!target || !target.alive) {
    pushEntry(state, "terminal", "warning", "Target solution collapsed. Acquire again.");
    resetLock(state);
    return;
  }

  const snapshot = getContactSnapshot(state, target);
  const fireEnvelope =
    target.alive &&
    target.type !== "monster" &&
    target.type !== "obstacle" &&
    target.type !== "decoy" &&
    target.type !== "leviathan" &&
    target.type !== "barnacle-swarm" &&
    snapshot.distance <= TORPEDO_RANGE;
  if (!fireEnvelope) {
    pushEntry(state, "terminal", "warning", "Target drifted outside the firing envelope.");
    return;
  }

  const weaponsOrder = issueStationOrder(state, "torpedo", {
    pressure: 28,
    fatigue: 10,
    commandHeat: 12,
  });
  if (state.crewRoster.members.length > 0 && !weaponsOrder.staffed) {
    pushEntry(state, "terminal", "warning", "No weapons crew on the tubes. Reassign someone before firing.");
    return;
  }

  state.player.torpedoes -= 1;
  const weaponQuality = state.crewRoster.members.length > 0 ? weaponsOrder.quality : 1;
  state.player.noise = clamp(state.player.noise + torpNoise + (1 - weaponQuality) * 10, 0, 100);
  setCue(state, "launch");
  recordIncident(state, "fire", "player", `Torpedo fired at ${target.label}`);

  const torpTrailDuration = Math.max(3, Math.round(snapshot.distance / 12));
  const lockQuality = state.lockProgress;
  let willHit = lockQuality >= 95;

  if (!willHit) {
    const hitRng = createRng(state.seed + state.tick * 41 + target.x * 3 + target.y * 5);
    const evade = target.aiState === "attack" ? 0.18 : target.aiState === "firing-solution" ? 0.1 : 0.04;
    const chance = clamp(0.45 + lockQuality / 120 - evade + (tType === "guided" ? 0.12 : 0), 0.25, 0.96);
    willHit = hitRng() <= chance;
  }

  state.torpedoTrails.push({
    id: `torp-${state.tick}-${state.player.torpedoes}`,
    startX: state.player.x,
    startY: state.player.y,
    endX: target.x,
    endY: target.y,
    createdTick: state.tick,
    duration: torpTrailDuration,
    hit: willHit && target.type !== "mimic",
  });

  if (target.type === "mimic") {
    state.sessionFlags[`mimic-revealed-${target.id}`] = true;
    pushEntry(state, "terminal", "mystery", `Torpedo passed through ${target.label}. It's not real. It never was.`);
    const rng = createRng(state.tick * 13 + target.x * 7);
    target.x = state.player.x + (rng() - 0.5) * 120;
    target.y = state.player.y + (rng() - 0.5) * 120;
    state.player.stress = clamp(state.player.stress + 15, 0, 100);
    return;
  }

  if (target.type === "noisemaker-sub" && target.noiseDecoyCount > 0) {
    const rng = createRng(state.tick * 23 + target.x * 11);
    if (rng() < 0.6) {
      target.noiseDecoyCount -= 1;
      pushEntry(state, "terminal", "warning", `Torpedo veered off course — ${target.label} deployed countermeasures. ${target.noiseDecoyCount} decoys remaining on target.`);
      state.contacts.push(
        createContactRecord(
          rng,
          `nm-decoy-${state.tick}-${target.id}`,
          "decoy",
          "Enemy Noisemaker",
          target.depth,
          "drift",
          0,
          1,
          { x: target.x + (rng() - 0.5) * 20, y: target.y + (rng() - 0.5) * 20 },
          { x: target.x, y: target.y },
          target.spawnGroupId,
          "hazard",
          0,
          rng() * 360,
        ),
      );
      return;
    }
  }

  if (!willHit) {
    pushEntry(state, "terminal", "warning", `${target.label} jinked out of the track. Torpedo missed wide.`);
    state.lockSolution.signature = clamp(state.lockSolution.signature - 18, 0, 100);
    updateStoredLockProgress(state);
    return;
  }

  target.hp -= torpDamage;
  setCue(state, "explosion");

  if (target.hp <= 0) {
    target.alive = false;
    resetLock(state);

    if (target.type === "submarine" || target.type === "ambush-sub" || target.type === "noisemaker-sub") {
      state.objective.subsDestroyed += 1;
    }

    if (target.type === "boat" || target.type === "destroyer" || target.type === "frigate" || target.type === "hunter-killer") {
      state.objective.boatsDestroyed += 1;
      if (target.detectionTimer < 30) {
        state.networkAlertLevel = clamp(state.networkAlertLevel - 20, 0, 100);
        pushEntry(state, "terminal", "info", `${target.label} silenced before reporting. Network alert reduced.`);
      }
    }

    applyKillAlertPenalty(state, target.label);
    pushEntry(state, "terminal", "info", `${target.label} broken apart. The water closed over the evidence.`);
    setCue(state, "success");
    for (const w of state.collapseWalls) {
      if (w.collapsed) continue;
      if (w.depth !== target.depth) continue;
      if (Math.hypot(target.x - w.x, target.y - w.y) < 25) {
        w.collapsed = true;
        pushEntry(state, "terminal", "alert", "The explosion brought down the tunnel wall! Passage sealed behind us.");
        setCue(state, "collapse");
        break;
      }
    }
    state.behaviorProfile.killCount++;
    maybeAddEventReaction(state, "first-kill");
    maybeAddNarration(state);
  } else {
    pushEntry(state, "terminal", "warning", `${target.label} damaged but still moving. Finish the conversation.`);
  }
}

function handleCrewCommand(state: GameState, input: string): boolean {
  const lower = input.toLowerCase();
  const roster = state.crewRoster;
  if (roster.members.length === 0) return false;

  // "r1", "r2", "r3" — resolve dilemma shorthand
  const resolveMatch = lower.match(/^r(\d)$/);
  if (resolveMatch && roster.activeDilemma) {
    const idx = parseInt(resolveMatch[1], 10) - 1;
    const d = roster.activeDilemma;
    if (idx >= 0 && idx < d.options.length) {
      pushEntry(state, "terminal", "info", `> ${d.options[idx].label}`);
      resolveDilemma(state, idx);
      state.stationEfficiency = computeStationEfficiency(roster);
    } else {
      pushEntry(state, "terminal", "warning", `Choose 1-${d.options.length}.`);
    }
    return true;
  }

  // "resolve N"
  if (lower.startsWith("resolve") && roster.activeDilemma) {
    const numMatch = lower.match(/(\d)/);
    if (numMatch) {
      const idx = parseInt(numMatch[1], 10) - 1;
      const d = roster.activeDilemma;
      if (idx >= 0 && idx < d.options.length) {
        pushEntry(state, "terminal", "info", `> ${d.options[idx].label}`);
        resolveDilemma(state, idx);
        state.stationEfficiency = computeStationEfficiency(roster);
      }
    }
    return true;
  }

  // "assign <name> <station>"
  if (lower.startsWith("assign") || lower.startsWith("transfer")) {
    const stations: StationId[] = ["sonar", "torpedo", "helm", "reactor", "sickbay"];
    const member = roster.members.find(
      (m) => m.alive && lower.includes(m.name.toLowerCase()),
    );
    const station = stations.find((s) => lower.includes(s));
    if (!member) {
      pushEntry(state, "terminal", "warning", "Specify crew name. Try: assign Vasquez sonar");
      return true;
    }
    if (!station) {
      pushEntry(state, "terminal", "warning", `Assign ${member.name} to: sonar, torpedo, helm, reactor, sickbay`);
      return true;
    }
    state.crewRoster = reassignCrew(roster, member.id, station);
    state.stationEfficiency = computeStationEfficiency(state.crewRoster);
    pushEntry(state, "terminal", "info", `${member.name} reassigned to ${station.toUpperCase()}.`);
    return true;
  }

  // "rest <name>"
  if (lower.startsWith("rest") || lower.startsWith("relieve")) {
    const member = roster.members.find(
      (m) => m.alive && m.station !== null && lower.includes(m.name.toLowerCase()),
    );
    if (!member) {
      pushEntry(state, "terminal", "warning", "Specify crew name. Try: rest Vasquez");
      return true;
    }
    state.crewRoster = reassignCrew(roster, member.id, null);
    state.stationEfficiency = computeStationEfficiency(state.crewRoster);
    pushEntry(state, "terminal", "info", `${member.name} pulled off station for rest.`);
    return true;
  }

  return false;
}

function handleTerminalInput(state: GameState, input: string) {
  const trimmed = input.trim();
  if (!trimmed) {
    return;
  }

  state.sessionFlags["tutorial:usedTerminal"] = true;
  const lower = trimmed.toLowerCase();
  if (lower === "crew" || lower.startsWith("crew")) {
    state.sessionFlags["tutorial:viewedCrew"] = true;
  }

  pushEntry(state, "captain", "info", `> ${trimmed}`);

  // Handle crew commands first (they need dynamic parameter parsing)
  if (handleCrewCommand(state, trimmed)) {
    return;
  }

  const result = parseDialogue(trimmed, state);
  if (!result) {
    return;
  }

  // Update response memory for anti-repetition cycling
  state.responseMemory[result.ruleId] = (state.responseMemory[result.ruleId] ?? 0) + 1;

  // Apply ORPHEUS personality transform based on corruption
  let responseText = result.response;
  if (state.corruption > 0) {
    const rng = createRng(state.seed + state.tick * 4391);
    responseText = transformOrpheusResponse(responseText, state.corruption, state, rng);
  }
  pushEntry(state, "terminal", result.tone, responseText);

  // Update conversation state
  const conv = state.conversation;
  conv.lastRuleId = result.ruleId;
  if (result.command.entity) {
    conv.recentEntity = result.command.entity.canonical;
    conv.recentTopic = result.command.entity.canonical;
  }
  if (result.ruleId === "__fallback__" || result.ruleId === "__ambiguous__") {
    conv.failureCooldown = 3;
  } else {
    conv.failureCooldown = Math.max(0, conv.failureCooldown - 1);
  }

  if (!result.action) {
    return;
  }

  switch (result.action.type) {
    case "PING":
      {
        const cooldownBefore = state.pingCooldown;
        applyPing(state);
        if (state.pingCooldown > cooldownBefore) {
          state.behaviorProfile.pingsIssued++;
        }
      }
      break;
    case "SET_VIEW":
      state.activeView = result.action.view;
      break;
    case "SET_DEPTH":
      if (result.action.depth !== state.player.depth) {
        applyDepthTransition(state, result.action.depth);
        // Heeded warning if depth change within 8 ticks
        if (state.tick - state.behaviorProfile.lastWarningTick <= 8) {
          state.behaviorProfile.lastWarningHeeded = true;
        }
      }
      break;
    case "SET_SPEED":
      state.player.speed = result.action.speed;
      break;
    case "LOCK_TARGET":
      cycleTargetAdvanced(state);
      break;
    case "FIRE":
      {
        const torpedoesBefore = state.player.torpedoes;
        fireTorpedoAdvanced(state);
        if (state.player.torpedoes < torpedoesBefore) {
          state.behaviorProfile.torpedoesFired += torpedoesBefore - state.player.torpedoes;
        }
      }
      break;
    case "QUIET":
      state.player.quietTicks = 16;
      state.behaviorProfile.quietCommands++;
      // Heeded warning if quiet within 8 ticks
      if (state.tick - state.behaviorProfile.lastWarningTick <= 8) {
        state.behaviorProfile.lastWarningHeeded = true;
      }
      break;
    case "SET_SESSION_FLAG":
      if (result.action.flag === "__chain_advance__") {
        advanceChain(state);
      } else {
        state.sessionFlags[result.action.flag] = true;
      }
      break;
    case "UNLOCK_LORE":
      addLoreUnlock(state, result.action.lore);
      break;
    case "REASSIGN_CREW":
      // Handled by handleCrewCommand pre-processor (needs dynamic params)
      break;
    case "RESOLVE_DILEMMA":
      // Handled by handleCrewCommand pre-processor (needs dynamic params)
      break;
  }
}

function stepDepth(current: DepthBand, delta: 1 | -1) {
  const index = depthIndex(current);
  return DEPTH_ORDER[clamp(index + delta, 0, DEPTH_ORDER.length - 1)];
}

function applyDepthTransition(state: GameState, newDepth: DepthBand) {
  const oldDepth = state.player.depth;
  state.previousDepth = oldDepth;
  state.player.depth = newDepth;
  state.depthTransitionTicks = 0;

  // Depth change creates transient noise — ballast tanks, pressure equalization
  state.player.noise = clamp(state.player.noise + 12, 0, 100);

  // Terminal feedback per depth band
  const metres = DEPTH_METRES[newDepth];
  const goingDeeper = depthIndex(newDepth) > depthIndex(oldDepth);

  if (newDepth === "surface") {
    pushEntry(state, "terminal", "warning", `Surfacing. ${metres}m. We are exposed — destroyers will see us.`);
    setCue(state, "ballast");
  } else if (newDepth === "periscope") {
    pushEntry(state, "terminal", "info", `Periscope depth. ${metres}m. Sonar degraded by surface noise.`);
    setCue(state, "ballast");
  } else if (newDepth === "deep") {
    pushEntry(state, "terminal", "info", `Standard depth. ${metres}m. ${goingDeeper ? "Below the thermocline — surface contacts harder to track." : "Rising above crush depth. Hull pressure normalizing."}`);
    setCue(state, "ballast");
  } else if (newDepth === "abyss") {
    pushEntry(state, "terminal", "alert", `Crush depth. ${metres}m. Hull under extreme pressure. Battery drain and hull stress increasing.`);
    setCue(state, "ballast");
  }

  // Crossing the thermocline is audible to nearby enemies
  if (crossesThermocline(oldDepth, newDepth)) {
    state.networkAlertLevel = clamp(state.networkAlertLevel + 5, 0, 100);
    if (!state.sessionFlags.thermoclineNote) {
      state.sessionFlags.thermoclineNote = true;
      pushEntry(state, "terminal", "info", "Crossing thermocline layer. Sonar propagation changes across the boundary.");
    }
  }
}

function turnPlayer(state: GameState, delta: number) {
  state.player.heading = wrapAngle(state.player.heading + delta);
}

// ─── Narrative systems ──────────────────────────────────────────────────────

function maybeAddAmbientNarration(state: GameState) {
  const rng = createRng(state.seed + state.tick * 7919);
  const corruption = state.corruption;

  // Ship ambient narratives
  const ambient = generateShipAmbient(state, corruption, rng);
  if (ambient) {
    pushEntry(state, "terminal", ambient.tone, ambient.text);
    const flag = getAmbientFlag(ambient.text);
    if (flag) state.sessionFlags[flag] = true;
  }

  // ORPHEUS behavior commentary (separate timing from ambient)
  if (state.tick % 80 === 0 && corruption >= 20) {
    const commentRng = createRng(state.seed + state.tick * 6271);
    const comment = generateBehaviorCommentary(state.behaviorProfile, corruption, state.tick, commentRng);
    if (comment) {
      pushEntry(state, "terminal", "mystery", comment);
    }
  }
}

function updateBehaviorTicks(state: GameState) {
  if (state.player.speed === "silent") state.behaviorProfile.ticksAtSilent++;
  if (state.player.speed === "flank") state.behaviorProfile.ticksAtFlank++;

  // Check if warning was ignored (8 ticks after warning, no heeding action)
  const bp = state.behaviorProfile;
  if (
    bp.lastWarningTick >= 0 &&
    !bp.lastWarningHeeded &&
    state.tick - bp.lastWarningTick === 9
  ) {
    bp.warningsIgnored++;
    bp.lastWarningHeeded = true; // stop counting this warning
  }
}

function maybeAddEventReaction(state: GameState, eventType: string) {
  const flag = `reaction-${eventType}`;
  if (state.sessionFlags[flag]) return;
  state.sessionFlags[flag] = true;

  const rng = createRng(state.seed + state.tick * 3571);
  const reaction = generateEventReaction(eventType, state, state.corruption, rng);
  if (reaction) {
    pushEntry(state, "captain", "mystery", reaction);
  }
}

function advanceChain(state: GameState) {
  // Find the active chain and advance its step flag
  for (const chain of CONVERSATION_CHAINS) {
    if (!state.sessionFlags[`${chain.id}-started`]) continue;
    // Find current step
    for (let step = chain.steps.length - 1; step >= 1; step--) {
      if (state.sessionFlags[`${chain.id}-${step}`]) {
        const next = step + 1;
        if (next < chain.steps.length) {
          state.sessionFlags[`${chain.id}-${next}`] = true;
          // Unlock lore if this step has one
          const chainStep = chain.steps[next];
          if (chainStep.loreUnlock) {
            addLoreUnlock(state, chainStep.loreUnlock);
          }
        }
        return;
      }
    }
    // Currently at step 0, advance to step 1
    state.sessionFlags[`${chain.id}-1`] = true;
    const chainStep = chain.steps[1];
    if (chainStep?.loreUnlock) {
      addLoreUnlock(state, chainStep.loreUnlock);
    }
    return;
  }
}

function reduceGameAction(state: GameState, action: GameAction): GameState {
  const next = structuredClone(state) as GameState;
  next.lastCue = null;

  if (action.type === "LOAD_UNLOCKS") {
    next.unlockRecord = mergeUnlockRecord(action.unlocks);
    return next;
  }

  if (action.type === "SET_MUTED") {
    next.unlockRecord.settings.muted = action.muted;
    return next;
  }
  if (action.type === "SET_SETTINGS") {
    next.unlockRecord.settings = { ...next.unlockRecord.settings, ...action.settings };
    return next;
  }

  if (action.type === "RESTART") {
    return createInitialState(action.seed ?? Date.now(), next.unlockRecord);
  }

  if (action.type === "NO_OP") {
    return next;
  }

  // Tutorial action gating (guided mode)
  if (next.tutorialProgress?.mode === "guided" && action.type !== "TICK") {
    const step = getCurrentStep(next);
    if (step && !isActionAllowed(step, action.type)) {
      // Record the blocked action for visual feedback
      next.tutorialProgress.blockedAction = action.type;
      next.tutorialProgress.blockedAtTick = next.tick;
      pushEntry(
        next,
        "terminal",
        "info",
        `ORPHEUS: ${getOrpheusLine("blocked", {
          seed: next.seed,
          tick: next.tick,
          retryCount: next.tutorialProgress.retryCount,
          skillRating: next.tutorialProgress.performance.skillRating,
          currentSection: step.section ?? null,
          completedSections: next.tutorialProgress.completedSections,
        })} ${step.instruction}`,
      );
      return next;
    }
    // Track non-TICK actions for stuck detection
    if (action.type !== "SET_VIEW" && action.type !== "TUTORIAL_SKIP_STEP" && next.tutorialProgress) {
      next.tutorialProgress.stuckTicks = 0;
      next.tutorialProgress.lastActionTick = next.tick;
    }
  }

  switch (action.type) {
    case "TICK":
      if (next.phase === "complete" || next.phase === "failed") {
        return next;
      }

      next.tick += 1;
      movePlayer(next);
      updateEnemyAI(next);
      updateHuntDirector(next);
      moveContacts(next);
      updateResources(next);
      updateCrewTick(next);
      applyPassiveSightings(next);
      checkProximityAlert(next);
      updateLockAdvanced(next);
      resolveDepthCharges(next);
      resolveIncomingTorpedoes(next);
      // Expire finished torpedo trails
      next.torpedoTrails = next.torpedoTrails.filter(
        (t) => next.tick - t.createdTick <= t.duration + 3,
      );
      resolveHazards(next);
      maybeAddNarration(next);
      maybeAddAmbientNarration(next);
      checkAndFireScenarioBeats(next, scenarioContext);
      {
        const crewRng = createRng(next.seed + next.tick * 97);
        checkCrewEvents(next, crewRng);
        // Surface active dilemma to comms log + brief terminal alert
        if (next.crewRoster.activeDilemma && !next.sessionFlags[`dilemma-shown-${next.crewRoster.activeDilemma.id}-${next.crewRoster.activeDilemma.tick}`]) {
          const d = next.crewRoster.activeDilemma;
          next.sessionFlags[`dilemma-shown-${d.id}-${d.tick}`] = true;
          // Add to comms log
          const member = next.crewRoster.members.find((m) => m.id === d.crewId);
          next.crewRoster.commsLog.push({
            id: `dilemma-${d.id}-${d.tick}`,
            speaker: member?.alive ? "crew" : "orpheus",
            crewName: member?.alive ? member.name : "ORPHEUS",
            text: d.text,
            tick: next.tick,
            options: d.options.map((o) => ({
              label: o.label,
              responseText: o.label,
              effect: o.effect,
            })),
          });
          // Brief terminal notification
          pushEntry(next, "terminal", d.urgent ? "alert" : "warning",
            `[CREW COMMS] ${member?.name ?? "Unknown"}: ${d.text.slice(0, 60)}${d.text.length > 60 ? "..." : ""}`);
        }
      }
      updateEnvironmentalFeatures(next);
      maybeForceMonsterSpawn(next);
      updateBehaviorTicks(next);
      // Tutorial coaching hints (fires at most one per check, every 8 ticks)
      if (next.sessionFlags.tutorialMode && next.tick % 8 === 0) {
        const hints = checkTutorialHints(next);
        for (const entry of hints.entries) {
          next.transcript.push(entry);
        }
        for (const flag of hints.flags) {
          next.sessionFlags[flag] = true;
        }
      }
      // Tutorial step advancement
      if (next.tutorialProgress) {
        advanceTutorialProgress(next, state);
      }
      resolveVictory(next);
      resolveDepletion(next);
      return next;
    case "TURN":
      if (next.player.bottomSitting) {
        next.player.bottomSitting = false;
        pushEntry(next, "terminal", "info", "Breaking bottom-sit. Systems online.");
      }
      turnPlayer(next, action.delta);
      return next;
    case "SET_SPEED":
      if (next.player.bottomSitting) {
        next.player.bottomSitting = false;
        pushEntry(next, "terminal", "info", "Breaking bottom-sit. Engines engaging.");
      }
      {
        const helmOrder = issueStationOrder(next, "helm", {
          pressure: action.speed === "flank" ? 12 : 6,
          fatigue: action.speed === "flank" ? 5 : 2,
          commandHeat: action.speed === "flank" ? 7 : 3,
        });
        const reactorOrder = issueStationOrder(next, "reactor", {
          pressure: action.speed === "flank" ? 16 : 7,
          fatigue: action.speed === "flank" ? 6 : 2,
          commandHeat: action.speed === "flank" ? 8 : 3,
        });
        if (Math.min(helmOrder.readiness, reactorOrder.readiness) < 35) {
          pushEntry(next, "terminal", "warning", "Engine order acknowledged under strain. Noise will spike until the watch recovers.");
        }
      }
      next.player.speed = action.speed;
      return next;
    case "STEP_DEPTH": {
      if (next.player.bottomSitting) {
        next.player.bottomSitting = false;
        pushEntry(next, "terminal", "info", "Breaking bottom-sit. Adjusting depth.");
      }
      {
        const helmOrder = issueStationOrder(next, "helm", { pressure: 10, fatigue: 4, commandHeat: 5 });
        const reactorOrder = issueStationOrder(next, "reactor", { pressure: 9, fatigue: 4, commandHeat: 5 });
        if (Math.min(helmOrder.readiness, reactorOrder.readiness) < 35) {
          pushEntry(next, "terminal", "warning", "Depth change executed with a tired watch. Expect extra noise.");
        }
      }
      const newDepth = stepDepth(next.player.depth, action.delta);
      if (newDepth !== next.player.depth) {
        applyDepthTransition(next, newDepth);
      }
      return next;
    }
    case "SET_DEPTH":
      if (action.depth !== next.player.depth) {
        applyDepthTransition(next, action.depth);
      }
      return next;
    case "SET_VIEW":
      next.activeView = action.view;
      return next;
    case "PING":
      {
        const cooldownBefore = next.pingCooldown;
        applyPing(next);
        if (next.pingCooldown > cooldownBefore) {
          next.behaviorProfile.pingsIssued++;
        }
      }
      return next;
    case "QUIET":
      {
        const helmOrder = issueStationOrder(next, "helm", { pressure: 7, fatigue: 2, commandHeat: 2 });
        const reactorOrder = issueStationOrder(next, "reactor", { pressure: 5, fatigue: 2, commandHeat: 2 });
        const quietTicks = Math.round(10 + Math.min(helmOrder.quality, reactorOrder.quality) * 8);
        next.player.quietTicks = quietTicks;
        pushEntry(next, "terminal", "info", `Quiet running engaged. Move like a rumor.${quietTicks < 15 ? " The watch is ragged - it will not hold for long." : ""}`);
      }
      next.behaviorProfile.quietCommands++;
      return next;
    case "LOCK_TARGET":
      cycleTargetAdvanced(next);
      return next;
    case "FIRE":
      {
        const torpedoesBefore = next.player.torpedoes;
        fireTorpedoAdvanced(next);
        if (next.player.torpedoes < torpedoesBefore) {
          next.behaviorProfile.torpedoesFired += torpedoesBefore - next.player.torpedoes;
        }
      }
      return next;
    case "DEPLOY_DECOY":
      deployDecoy(next);
      return next;
    case "TERMINAL_INPUT":
      handleTerminalInput(next, action.input);
      return next;
    case "SET_SESSION_FLAG":
      next.sessionFlags[action.flag] = true;
      return next;
    case "UNLOCK_LORE":
      addLoreUnlock(next, action.lore);
      return next;
    case "REASSIGN_CREW": {
      const member = next.crewRoster.members.find((m) => m.id === action.crewId);
      if (member && member.alive) {
        next.crewRoster = reassignCrew(next.crewRoster, action.crewId, action.station);
        next.stationEfficiency = computeStationEfficiency(next.crewRoster);
        const stationLabel = action.station ? action.station.toUpperCase() : "rest";
        pushEntry(next, "terminal", "info", `${member.name} reassigned to ${stationLabel}.`);
      }
      return next;
    }
    case "RESOLVE_DILEMMA": {
      if (next.crewRoster.activeDilemma) {
        resolveDilemmaViaComms(next, action.optionIndex);
      }
      return next;
    }
    case "CREW_COMMS_START": {
      startCrewConversation(next, action.crewId);
      return next;
    }
    case "CREW_COMMS_RESPOND": {
      respondToCrewConversation(next, action.optionIndex);
      return next;
    }
    case "BOTTOM_SIT":
      applyBottomSit(next);
      return next;
    case "EMERGENCY_BLOW":
      applyEmergencyBlow(next);
      return next;
    case "KNUCKLE_TURN":
      applyKnuckleTurn(next);
      return next;
    case "TOGGLE_PASSIVE_SONAR":
      applyTogglePassiveSonar(next);
      return next;
    case "FIRE_NOISEMAKER":
      fireNoisemakerTorpedo(next);
      return next;
    case "TUTORIAL_SKIP_STEP":
      if (skipCurrentTutorialStep(next)) {
        return next;
      }
      return next;
    default:
      return next;
  }
}

const tutorialPlugin: GameEnginePlugin = {
  id: "tutorial-guidance",
  beforeDispatch({ state, action }) {
    if (!state.tutorialProgress || state.tutorialProgress.mode !== "guided") {
      return;
    }

    if (action.type === "TERMINAL_INPUT") {
      const trimmed = action.input.trim();
      if (trimmed.toLowerCase() === "skip" && state.tutorialProgress.skipAvailable) {
        return { action: { type: "TUTORIAL_SKIP_STEP" } };
      }

      const feedback = getLiveCommandFeedback(state, action.input);
      if (!feedback) {
        return;
      }

      const prepared = structuredClone(state) as GameState;
      const progress = prepared.tutorialProgress;
      if (!progress) {
        return;
      }

      if (feedback.valid) {
        progress.commandFeedback = null;
        progress.commandFeedbackTick = 0;
        progress.latestToast = null;
        progress.lastAcceptedCommand = trimmed;
        return { state: prepared };
      }

      const voice = getOrpheusLine("validation", {
        seed: prepared.seed,
        tick: prepared.tick,
        retryCount: progress.retryCount,
        skillRating: progress.performance.skillRating,
        currentSection: getCurrentStep(prepared)?.section ?? null,
        completedSections: progress.completedSections,
      });
      const hint = feedback.hint ?? "Try again.";
      progress.commandFeedback = feedback;
      progress.commandFeedbackTick = prepared.tick;
      progress.blockedAction = "TERMINAL_INPUT";
      progress.blockedAtTick = prepared.tick;
      progress.latestToast = {
        kind: "validation",
        lines: [voice, hint],
        tick: prepared.tick,
      };
      progress.nudgeTick = prepared.tick;
      pushEntry(prepared, "terminal", "warning", `ORPHEUS: ${voice} ${hint}`);
      return {
        state: prepared,
        action: { type: "NO_OP" },
      };
    }
  },
  afterDispatch({ previousState, state, action }) {
    if (!state.tutorialProgress) {
      return state;
    }

    recordTutorialTransition(previousState, state);

    if (
      action.type !== "TICK" &&
      action.type !== "NO_OP" &&
      action.type !== "TUTORIAL_SKIP_STEP" &&
      state.tutorialProgress.mode === "guided"
    ) {
      maybeRetryTutorialStep(previousState, state);
    }

    return state;
  },
};

export const gameEngine = createGameEngine({
  createState(options = {}) {
    return createBaseInitialState(
      options.seed,
      options.unlocks,
      options.zone,
      options.loadout,
    );
  },
  reduce: reduceGameAction,
  mechanics: CORE_GAME_MECHANICS,
  plugins: [tutorialPlugin],
});

export function createInitialState(
  seed = Date.now(),
  unlocks: UnlockRecord = defaultUnlockRecord,
  zone?: ZoneTemplate,
  loadout?: Loadout,
): GameState {
  return gameEngine.createState({ seed, unlocks, zone, loadout });
}

export function gameReducer(state: GameState, action: GameAction): GameState {
  return gameEngine.dispatch(state, action);
}

// ─── Radar rendering ───────────────────────────────────────────────────────────

export function renderRadar(state: GameState, cols = 43, rows = 21): string {
  const cx = Math.floor(cols / 2);
  const cy = Math.floor(rows / 2);

  // ASCII chars are roughly 2.1× taller than wide — correct so circles look circular
  const ASPECT = 2.1;

  // Maximum display radius in x-cell units (leave 1-cell margin)
  const maxR = Math.min(cx - 1, (cy - 1) * ASPECT) * 0.88;

  // World units per x-cell
  const worldScale = PING_RANGE / maxR;

  const grid: string[][] = Array.from({ length: rows }, () => Array(cols).fill(" "));

  const setCell = (x: number, y: number, ch: string) => {
    if (x >= 0 && x < cols && y >= 0 && y < rows) grid[y][x] = ch;
  };

  // Heading-up projection: relativeBearing 0 = ahead = TOP
  // Formula: screenAngle = (bearing − 90)° so that 0° maps to (0,−1) = up
  const toScreen = (relBearing: number, worldDist: number): [number, number] => {
    const rad = ((relBearing - 90) * Math.PI) / 180;
    const sx = Math.round(cx + Math.cos(rad) * (worldDist / worldScale));
    const sy = Math.round(cy + (Math.sin(rad) * worldDist) / worldScale / ASPECT);
    return [sx, sy];
  };

  // ── Heading-up inverse projection: screen cell → world coords ─────────────
  // Forward: screenAngle = bearing - heading - 90°, i.e. rotation by -(heading + 90°)
  // Inverse: rotate screen offsets by +(heading + 90°) back to world
  const headingRad = (state.player.heading * Math.PI) / 180;
  const invCos = -Math.sin(headingRad); // cos(heading + PI/2)
  const invSin = Math.cos(headingRad);  // sin(heading + PI/2)
  const screenToWorld = (sx: number, sy: number): [number, number] => {
    const screenDx = (sx - cx) * worldScale;
    const screenDy = (sy - cy) * ASPECT * worldScale;
    return [
      state.player.x + screenDx * invCos - screenDy * invSin,
      state.player.y + screenDx * invSin + screenDy * invCos,
    ];
  };

  // ── Range rings + sweep + terrain — single pass over all cells ───────────
  const ringCellRadii = [PING_RANGE * 0.33, PING_RANGE * 0.66, PING_RANGE].map(
    (r) => r / worldScale,
  );

  // Sweep: one full clockwise rotation every 48 ticks (~13.4 s)
  const sweepDeg = (state.tick * 7.5) % 360;
  const TRAIL = 32; // degrees of phosphor trail

  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const dx = x - cx;
      const dy = (y - cy) * ASPECT; // aspect-corrected distance
      const r = Math.hypot(dx, dy);

      if (r > maxR + 0.6) continue;

      // ── Terrain walls — only render the edge outline ──────────────────
      const [wx, wy] = screenToWorld(x, y);
      const sd = terrainSDF(wx, wy, state.player.depth);
      if (sd > 0 && sd < worldScale * 3) {
        // Near the wall edge — draw outline
        grid[y][x] = sd < worldScale * 1.2 ? "▓" : "░";
        continue;
      } else if (sd >= worldScale * 3) {
        // Deep inside rock — leave dark
        continue;
      }

      // Range rings
      for (let i = 0; i < ringCellRadii.length; i += 1) {
        if (Math.abs(r - ringCellRadii[i]) < 0.58) {
          grid[y][x] = i === 2 ? ":" : ".";
          break;
        }
      }

      // Sweep — angle measured clockwise from north (top)
      if (r > 0.5) {
        const cellDeg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
        const fromSweep = ((sweepDeg - cellDeg) + 360) % 360;
        if (fromSweep <= TRAIL) {
          const cur = grid[y][x];
          if (fromSweep < 2.5) {
            grid[y][x] = ",";
          } else if (fromSweep < 10 && (cur === " " || cur === "." || cur === ":")) {
            grid[y][x] = "'";
          } else if (fromSweep < 26 && cur === " ") {
            grid[y][x] = "`";
          }
        }
      }
    }
  }

  // ── Player heading vector (short line from center toward heading direction) ─
  const hdgRad = ((state.player.heading - 90) * Math.PI) / 180;
  const hdgLen = Math.round(maxR * 0.28);
  for (let step = 1; step <= hdgLen; step += 1) {
    const hx = Math.round(cx + Math.cos(hdgRad) * step);
    const hy = Math.round(cy + (Math.sin(hdgRad) * step) / ASPECT);
    setCell(hx, hy, step === hdgLen ? "^" : "·");
  }

  // ── Bearing markers just outside the outer ring ────────────────────────────
  // Labels are relative to player heading (0 = ahead)
  const brgLabels: [number, string][] = [
    [0, "↑"], [90, "→"], [180, "↓"], [270, "←"],
  ];
  for (const [relBrg, label] of brgLabels) {
    const rad = ((relBrg - 90) * Math.PI) / 180;
    const outerR = maxR * (1 / 0.88) + 0.5; // just outside maxR
    const mx = Math.round(cx + Math.cos(rad) * outerR);
    const my = Math.round(cy + (Math.sin(rad) * outerR) / ASPECT);
    setCell(mx, my, label);
  }

  // ── Ping flash ring ────────────────────────────────────────────────────────
  if (state.pingFlash > 0) {
    const pingCellR = (state.pingFlash / 8) * maxR;
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        const dx = x - cx;
        const dy = (y - cy) * ASPECT;
        if (Math.abs(Math.hypot(dx, dy) - pingCellR) < 0.6) {
          grid[y][x] = state.pingFlash % 2 === 0 ? "*" : "+";
        }
      }
    }
  }

  // ── Low-battery noise ──────────────────────────────────────────────────────
  if (state.player.battery < 30) {
    const seed = (state.tick * 7 + state.seed) >>> 0;
    const count = state.player.battery < 15 ? 22 : 9;
    for (let i = 0; i < count; i += 1) {
      const jx = Math.floor((((seed * (i * 2 + 1) * 2654435769) >>> 0) / 4294967296) * cols);
      const jy = Math.floor((((seed * (i * 2 + 3) * 2246822519) >>> 0) / 4294967296) * rows);
      if (grid[jy]?.[jx] === " ") grid[jy][jx] = "`";
    }
  }

  // ── Player marker ──────────────────────────────────────────────────────────
  grid[cy][cx] = "+";

  // ── Contact shapes — multi-cell ASCII art silhouettes ───────────────────────
  // Body cells only overwrite background chars (space, range rings, sweep marks)
  const isRadarBg = (ch: string) => " .:`',·".includes(ch);
  const stampBody = (offsets: [number, number, string][], cx0: number, cy0: number) => {
    for (const [dx, dy, ch] of offsets) {
      const x = cx0 + dx, y = cy0 + dy;
      if (x >= 0 && x < cols && y >= 0 && y < rows && isRadarBg(grid[y][x])) {
        grid[y][x] = ch;
      }
    }
  };

  // ── Shape definitions ─────────────────────────────────────────────────────
  // Each shape: [dx, dy, char][] offsets from contact center position.
  // Uses Unicode block chars (█▄▀▌▐▓░) to create filled silhouettes.

  // Submarine — pointed cigar hull (top-down)
  //  ▄█▄
  // <▌s▐>
  //  ▀█▀
  const SHAPE_SUB: [number, number, string][] = [
    [-1,-1,"▄"],[0,-1,"█"],[1,-1,"▄"],
    [-2,0,"<"],[-1,0,"▌"],[1,0,"▐"],[2,0,">"],
    [-1,1,"▀"],[0,1,"█"],[1,1,"▀"],
  ];

  // Destroyer — wide armored warship hull
  //  ▄███▄
  // <█▌D▐█>
  //  ▀███▀
  const SHAPE_DEST: [number, number, string][] = [
    [-2,-1,"▄"],[-1,-1,"█"],[0,-1,"█"],[1,-1,"█"],[2,-1,"▄"],
    [-3,0,"<"],[-2,0,"█"],[-1,0,"▌"],[1,0,"▐"],[2,0,"█"],[3,0,">"],
    [-2,1,"▀"],[-1,1,"█"],[0,1,"█"],[1,1,"█"],[2,1,"▀"],
  ];

  // Boat — round bulky merchant hull (no pointed bow)
  //  ▄███▄
  //  █▌b▐█
  //  ▀███▀
  const SHAPE_BOAT: [number, number, string][] = [
    [-2,-1,"▄"],[-1,-1,"█"],[0,-1,"█"],[1,-1,"█"],[2,-1,"▄"],
    [-2,0,"█"],[-1,0,"▌"],[1,0,"▐"],[2,0,"█"],
    [-2,1,"▀"],[-1,1,"█"],[0,1,"█"],[1,1,"█"],[2,1,"▀"],
  ];

  // Monster (dormant) — faint ethereal wisps
  //  .·.
  // ·.~.·
  //  .·.
  const SHAPE_MON_DORMANT: [number, number, string][] = [
    [-1,-1,"."],[0,-1,"·"],[1,-1,"."],
    [-2,0,"·"],[-1,0,"."],[1,0,"."],[2,0,"·"],
    [-1,1,"."],[0,1,"·"],[1,1,"."],
  ];

  // Monster (approaching) — solidifying dark mass
  //  ▄▓▓▓▄
  //  ▓▌?▐▓
  //  ▀▓▓▓▀
  const SHAPE_MON_APPROACH: [number, number, string][] = [
    [-2,-1,"▄"],[-1,-1,"▓"],[0,-1,"▓"],[1,-1,"▓"],[2,-1,"▄"],
    [-2,0,"▓"],[-1,0,"▌"],[1,0,"▐"],[2,0,"▓"],
    [-2,1,"▀"],[-1,1,"▓"],[0,1,"▓"],[1,1,"▓"],[2,1,"▀"],
  ];

  // Monster (striking) — massive amorphous blob
  //  ▓█████▓
  //  ██▌!▐██
  //  ▓█████▓
  const SHAPE_MON_STRIKE: [number, number, string][] = [
    [-3,-1,"▓"],[-2,-1,"█"],[-1,-1,"█"],[0,-1,"█"],[1,-1,"█"],[2,-1,"█"],[3,-1,"▓"],
    [-3,0,"█"],[-2,0,"█"],[-1,0,"▌"],[1,0,"▐"],[2,0,"█"],[3,0,"█"],
    [-3,1,"▓"],[-2,1,"█"],[-1,1,"█"],[0,1,"█"],[1,1,"█"],[2,1,"█"],[3,1,"▓"],
  ];

  // Obstacle — rocky formation with density gradient
  //  ░▓█▓░
  //  ▓███▓
  //  ░▓█▓░
  const SHAPE_OBSTACLE: [number, number, string][] = [
    [-2,-1,"░"],[-1,-1,"▓"],[0,-1,"█"],[1,-1,"▓"],[2,-1,"░"],
    [-2,0,"▓"],[-1,0,"█"],[1,0,"█"],[2,0,"▓"],
    [-2,1,"░"],[-1,1,"▓"],[0,1,"█"],[1,1,"▓"],[2,1,"░"],
  ];

  // Echo-hunter — stealthy predator, jaws closing inward
  //  ▄█▄
  // >▌H▐<
  //  ▀█▀
  const SHAPE_ECHO: [number, number, string][] = [
    [-1,-1,"▄"],[0,-1,"█"],[1,-1,"▄"],
    [-2,0,">"],[-1,0,"▌"],[1,0,"▐"],[2,0,"<"],
    [-1,1,"▀"],[0,1,"█"],[1,1,"▀"],
  ];

  // Mimic (revealed) — uncertain flickering form
  //  ▄▓▄
  // (▌?▐)
  //  ▀▓▀
  const SHAPE_MIMIC: [number, number, string][] = [
    [-1,-1,"▄"],[0,-1,"▓"],[1,-1,"▄"],
    [-2,0,"("],[-1,0,"▌"],[1,0,"▐"],[2,0,")"],
    [-1,1,"▀"],[0,1,"▓"],[1,1,"▀"],
  ];

  // Depth-worm — long segmented creature
  //  ▄▄█▄▄
  // ≈█▌W▐█≈
  //  ▀▀█▀▀
  const SHAPE_WORM: [number, number, string][] = [
    [-2,-1,"▄"],[-1,-1,"▄"],[0,-1,"█"],[1,-1,"▄"],[2,-1,"▄"],
    [-3,0,"≈"],[-2,0,"█"],[-1,0,"▌"],[1,0,"▐"],[2,0,"█"],[3,0,"≈"],
    [-2,1,"▀"],[-1,1,"▀"],[0,1,"█"],[1,1,"▀"],[2,1,"▀"],
  ];

  // The-choir — harmonic ethereal presence
  // ~▄▓▄~
  //  ▓▌C▐▓
  // ~▀▓▀~
  const SHAPE_CHOIR: [number, number, string][] = [
    [-2,-1,"~"],[-1,-1,"▄"],[0,-1,"▓"],[1,-1,"▄"],[2,-1,"~"],
    [-2,0,"▓"],[-1,0,"▌"],[1,0,"▐"],[2,0,"▓"],
    [-2,1,"~"],[-1,1,"▀"],[0,1,"▓"],[1,1,"▀"],[2,1,"~"],
  ];

  // Decoy — small spherical object
  //  ▄
  // (*)
  //  ▀
  const SHAPE_DECOY: [number, number, string][] = [
    [0,-1,"▄"],
    [-1,0,"("],[1,0,")"],
    [0,1,"▀"],
  ];

  // Target lock (complete) — bold box frame
  // ╔═══╗
  // ║ @ ║
  // ╚═══╝
  const SHAPE_TARGET_LOCK: [number, number, string][] = [
    [-2,-1,"╔"],[-1,-1,"═"],[0,-1,"═"],[1,-1,"═"],[2,-1,"╗"],
    [-2,0,"║"],[2,0,"║"],
    [-2,1,"╚"],[-1,1,"═"],[0,1,"═"],[1,1,"═"],[2,1,"╝"],
  ];

  // Target tracking — thin box frame
  // ┌───┐
  // │ & │
  // └───┘
  const SHAPE_TARGET_TRACK: [number, number, string][] = [
    [-2,-1,"┌"],[-1,-1,"─"],[0,-1,"─"],[1,-1,"─"],[2,-1,"┐"],
    [-2,0,"│"],[2,0,"│"],
    [-2,1,"└"],[-1,1,"─"],[0,1,"─"],[1,1,"─"],[2,1,"┘"],
  ];

  for (const contact of state.contacts) {
    const snapshot = getContactSnapshot(state, contact);
    if (!contact.alive) continue;
    const fadedEcho = contact.revealedTicks > 0 && contact.revealedTicks < 4;
    const monsterClose = contact.type === "monster" && snapshot.distance < 25;
    const surfaceVisible = (contact.type === "boat" || contact.type === "destroyer") &&
      (contact.revealedTicks > 0 || contact.seenByPeriscope);
    const echoHunterVisible = contact.type === "echo-hunter" && contact.revealedTicks > 0;
    const depthWormVisible = contact.type === "depth-worm";
    const choirVisible = contact.type === "the-choir" && snapshot.distance < 60;
    const mimicVisible = contact.type === "mimic" && (contact.revealedTicks > 0 || snapshot.visible);
    const decoyVisible = contact.type === "decoy" && contact.alive;
    if (!snapshot.visible && !fadedEcho && !monsterClose && !surfaceVisible &&
        !echoHunterVisible && !depthWormVisible && !choirVisible && !mimicVisible && !decoyVisible) continue;

    const plotDist = Math.min(snapshot.distance, PING_RANGE * 0.98);
    const [sx, sy] = toScreen(snapshot.relativeBearing, plotDist);
    if (sx < 0 || sx >= cols || sy < 0 || sy >= rows) continue;

    let center: string;
    let body: [number, number, string][];

    if (contact.id === state.targetId) {
      const fireReady = state.lockProgress >= getFireControlThreshold(state);
      center = fireReady ? "@" : "&";
      body = fireReady ? SHAPE_TARGET_LOCK : SHAPE_TARGET_TRACK;
    } else if (contact.type === "submarine") {
      const ai = contact.aiState;
      center = ai === "attack" ? "E" : ai === "firing-solution" ? "!" : ai === "track" ? "S" : "s";
      body = SHAPE_SUB;
    } else if (contact.type === "destroyer") {
      center = contact.aiState === "attack" ? "D" : "d";
      body = SHAPE_DEST;
    } else if (contact.type === "boat") {
      center = "b";
      body = SHAPE_BOAT;
    } else if (contact.type === "monster") {
      const stage = contact.monsterStage;
      if (stage === "striking") { center = "!"; body = SHAPE_MON_STRIKE; }
      else if (stage === "approaching") { center = "?"; body = SHAPE_MON_APPROACH; }
      else { center = "~"; body = SHAPE_MON_DORMANT; }
    } else if (contact.type === "echo-hunter") {
      if (contact.revealedTicks <= 0) { center = " "; body = []; }
      else { center = "H"; body = SHAPE_ECHO; }
    } else if (contact.type === "mimic") {
      if (state.sessionFlags[`mimic-revealed-${contact.id}`]) {
        center = "?"; body = SHAPE_MIMIC;
      } else {
        center = "s"; body = SHAPE_SUB;
      }
    } else if (contact.type === "depth-worm") {
      center = "W"; body = SHAPE_WORM;
    } else if (contact.type === "the-choir") {
      center = "C"; body = SHAPE_CHOIR;
    } else if (contact.type === "decoy") {
      if (contact.revealedTicks <= 0) { center = " "; body = []; }
      else { center = "*"; body = SHAPE_DECOY; }
    } else {
      center = "#"; body = SHAPE_OBSTACLE;
    }

    // Stamp body first (background only), then center (always overwrites)
    stampBody(body, sx, sy);
    grid[sy][sx] = center;

    // Fading echo — ring of dots around decaying shape
    if (fadedEcho && !snapshot.visible) {
      const maxDx = body.reduce((m, [dx]) => Math.max(m, Math.abs(dx)), 1);
      for (let dy = -1; dy <= 1; dy++) {
        setCell(sx - maxDx - 1, sy + dy, "·");
        setCell(sx + maxDx + 1, sy + dy, "·");
      }
      setCell(sx, sy - 2, "·");
      setCell(sx, sy + 2, "·");
    }
  }

  return grid.map((row) => row.join("")).join("\n");
}

// ─── Proximity rendering ───────────────────────────────────────────────────────

export function renderProximity(state: GameState) {
  // Inner content width = 20 chars; full row = "| " + 20 + "|" = 23
  function row(content: string): string {
    return `| ${content.slice(0, 20).padEnd(20)}|`;
  }

  function sectorBar(active: boolean, intensity: number): string {
    if (!active) return "[...]";
    const blocks = intensity > 0.6 ? "###" : intensity > 0.3 ? "##." : "#..";
    return `[${blocks}]`;
  }

  const N = Math.round(state.player.noise).toString().padStart(3);
  const S = Math.round(state.player.stress).toString().padStart(3);

  const lines: string[] = [
    "+---------------------+",
    row("PROXIMITY"),
    row(`NOISE ${N} | STRESS ${S}`),
    row(`DEPTH ${state.player.depth}`),
    "+---------------------+",
  ];

  const hazards = state.contacts
    .filter((c) => c.alive && (c.type === "monster" || c.type === "obstacle"))
    .map((c) => ({
      c,
      snap: getContactSnapshot(state, c),
      dd: Math.abs(depthIndex(state.player.depth) - depthIndex(c.depth)),
    }))
    .filter((h) => h.dd <= 1)
    .sort((a, b) => a.snap.distance - b.snap.distance);

  if (hazards.length === 0) {
    lines.push(row("CLEAR WATER"));
    lines.push(row("P[...] B[...] S[...]"));
    lines.push(row("  AFT [...]"));
    lines.push(row(""));
  } else {
    const { c, snap } = hazards[0];
    const dist = snap.distance;
    const intensity = dist < 8 ? 1.0 : dist < 16 ? 0.67 : 0.33;
    const rb = snap.relativeBearing;

    const portActive = rb < -30 && rb > -150;
    const bowActive = Math.abs(rb) <= 30;
    const starActive = rb > 30 && rb < 150;
    const aftActive = Math.abs(rb) > 150;

    const typeTag = c.type === "monster" ? "MON" : "OBS";
    const level = dist < 10 ? "RED  " : dist < 20 ? "AMBER" : "GREEN";
    const stageTag = c.type === "monster" ? ` ${c.monsterStage.slice(0, 4).toUpperCase()}` : "";

    lines.push(row(`${c.label.slice(0, 14).padEnd(14)} [${typeTag}]`));
    lines.push(row(`RNG${dist.toFixed(1).padStart(6)} BRG${Math.round(snap.bearing).toString().padStart(4)}`));
    lines.push(row(`${level}${stageTag}`));
    lines.push(row(`P${sectorBar(portActive, intensity)} B${sectorBar(bowActive, intensity)} S${sectorBar(starActive, intensity)}`));
    lines.push(row(`  AFT ${sectorBar(aftActive, intensity)}`));
  }

  // Second hazard compact line
  if (hazards.length > 1) {
    const { c: c2, snap: s2 } = hazards[1];
    const t2 = c2.type === "monster" ? "MON" : "OBS";
    lines.push(row(`${c2.label.slice(0, 10).padEnd(10)} ${t2}${s2.distance.toFixed(0).padStart(5)}`));
  } else {
    lines.push(row(""));
  }

  lines.push("+---------------------+");

  return lines.join("\n");
}

// ─── HUD helpers ──────────────────────────────────────────────────────────────

export function summarizeTarget(state: GameState) {
  if (!state.targetId) {
    return "NO TARGET";
  }

  const contact = state.contacts.find((entry) => entry.id === state.targetId);
  if (!contact) {
    return "NO TARGET";
  }

  const snapshot = getContactSnapshot(state, contact);
  const lockStage = getLockStage(state);
  const axis = state.lockSolution.weakestAxis ? ` ${state.lockSolution.weakestAxis.toUpperCase()}` : "";
  const stageLabel = lockStage === "fire-ready" ? "FIRE READY" : lockStage === "locked" ? `LOCK ${Math.round(state.lockProgress)}%${axis}` : `TRACK ${Math.round(state.lockProgress)}%${axis}`;
  return `${contact.label.toUpperCase()} | RNG ${snapshot.distance.toFixed(1)} | BRG ${Math.round(snapshot.bearing)} | ${stageLabel}`;
}

// ─── Debug map rendering ────────────────────────────────────────────────────────
// Top-down 2D view of the entire world. All contacts shown regardless of depth.
// Multi-cell silhouettes using block chars (█▄▀▌▐▓░). Depth suffix after shape.

export function renderDebugMap(state: GameState, cols = 72, rows = 36): string {
  const WORLD = WORLD_LIMIT; // ±180 units
  const cx = Math.floor(cols / 2);
  const cy = Math.floor(rows / 2);
  // World units per cell (account for 2:1 char aspect ratio)
  const scaleX = (WORLD * 2) / cols;
  const scaleY = (WORLD * 2) / rows;

  const grid: string[][] = Array.from({ length: rows }, () => Array(cols).fill(" "));

  // Terrain walls — only render edges, leave deep rock as empty
  for (let sy = 0; sy < rows; sy++) {
    for (let sx = 0; sx < cols; sx++) {
      const wx = (sx - cx) * scaleX;
      const wy = (sy - cy) * scaleY;
      const sd = terrainSDF(wx, wy, state.player.depth);
      if (sd > 0 && sd < scaleX * 3) {
        grid[sy][sx] = sd < scaleX * 1.2 ? "▓" : "░";
      }
    }
  }

  // Border box
  for (let x = 0; x < cols; x++) { grid[0][x] = "-"; grid[rows - 1][x] = "-"; }
  for (let y = 0; y < rows; y++) { grid[y][0] = "|"; grid[y][cols - 1] = "|"; }
  grid[0][0] = "+"; grid[0][cols - 1] = "+"; grid[rows - 1][0] = "+"; grid[rows - 1][cols - 1] = "+";

  const depthChar: Record<DepthBand, string> = { surface: "s", periscope: "p", deep: "d", abyss: "a" };
  const isMapBg = (ch: string) => ch === " ";
  const stampMapBody = (offsets: [number, number, string][], cx0: number, cy0: number) => {
    for (const [dx, dy, ch] of offsets) {
      const x = cx0 + dx, y = cy0 + dy;
      if (x >= 1 && x < cols - 1 && y >= 1 && y < rows - 1 && isMapBg(grid[y][x])) {
        grid[y][x] = ch;
      }
    }
  };

  // Contacts — multi-cell silhouettes (same shapes as radar + depth label)
  for (const c of state.contacts) {
    if (!c.alive) continue;
    const sx = Math.round(cx + c.x / scaleX);
    const sy = Math.round(cy + c.y / scaleY);
    if (sx < 1 || sx >= cols - 1 || sy < 1 || sy >= rows - 1) continue;

    const dp = depthChar[c.depth];
    let center: string;
    let body: [number, number, string][];

    //  ▄█▄         ▄███▄        ▄███▄
    // <▌S▐> dp    <█▌D▐█> dp    █▌b▐█   dp    etc.
    //  ▀█▀         ▀███▀        ▀███▀
    if (c.type === "submarine") {
      center = c.aiState === "attack" ? "E" : "S";
      body = [
        [-1,-1,"▄"],[0,-1,"█"],[1,-1,"▄"],
        [-2,0,"<"],[-1,0,"▌"],[1,0,"▐"],[2,0,">"],[4,0,dp],
        [-1,1,"▀"],[0,1,"█"],[1,1,"▀"],
      ];
    } else if (c.type === "destroyer") {
      center = "D";
      body = [
        [-2,-1,"▄"],[-1,-1,"█"],[0,-1,"█"],[1,-1,"█"],[2,-1,"▄"],
        [-3,0,"<"],[-2,0,"█"],[-1,0,"▌"],[1,0,"▐"],[2,0,"█"],[3,0,">"],[5,0,dp],
        [-2,1,"▀"],[-1,1,"█"],[0,1,"█"],[1,1,"█"],[2,1,"▀"],
      ];
    } else if (c.type === "boat") {
      center = "B";
      body = [
        [-2,-1,"▄"],[-1,-1,"█"],[0,-1,"█"],[1,-1,"█"],[2,-1,"▄"],
        [-2,0,"█"],[-1,0,"▌"],[1,0,"▐"],[2,0,"█"],[4,0,dp],
        [-2,1,"▀"],[-1,1,"█"],[0,1,"█"],[1,1,"█"],[2,1,"▀"],
      ];
    } else if (c.type === "monster") {
      center = c.monsterStage === "dormant" ? "m" : "M";
      if (c.monsterStage === "striking") {
        body = [
          [-3,-1,"▓"],[-2,-1,"█"],[-1,-1,"█"],[0,-1,"█"],[1,-1,"█"],[2,-1,"█"],[3,-1,"▓"],
          [-3,0,"█"],[-2,0,"█"],[-1,0,"▌"],[1,0,"▐"],[2,0,"█"],[3,0,"█"],[5,0,dp],
          [-3,1,"▓"],[-2,1,"█"],[-1,1,"█"],[0,1,"█"],[1,1,"█"],[2,1,"█"],[3,1,"▓"],
        ];
      } else if (c.monsterStage === "approaching") {
        body = [
          [-2,-1,"▄"],[-1,-1,"▓"],[0,-1,"▓"],[1,-1,"▓"],[2,-1,"▄"],
          [-2,0,"▓"],[-1,0,"▌"],[1,0,"▐"],[2,0,"▓"],[4,0,dp],
          [-2,1,"▀"],[-1,1,"▓"],[0,1,"▓"],[1,1,"▓"],[2,1,"▀"],
        ];
      } else {
        body = [
          [-1,-1,"."],[0,-1,"·"],[1,-1,"."],
          [-2,0,"·"],[-1,0,"."],[1,0,"."],[2,0,"·"],[4,0,dp],
          [-1,1,"."],[0,1,"·"],[1,1,"."],
        ];
      }
    } else if (c.type === "echo-hunter") {
      center = "H";
      body = [
        [-1,-1,"▄"],[0,-1,"█"],[1,-1,"▄"],
        [-2,0,">"],[-1,0,"▌"],[1,0,"▐"],[2,0,"<"],[4,0,dp],
        [-1,1,"▀"],[0,1,"█"],[1,1,"▀"],
      ];
    } else if (c.type === "mimic") {
      center = "?";
      body = [
        [-1,-1,"▄"],[0,-1,"▓"],[1,-1,"▄"],
        [-2,0,"("],[-1,0,"▌"],[1,0,"▐"],[2,0,")"],[4,0,dp],
        [-1,1,"▀"],[0,1,"▓"],[1,1,"▀"],
      ];
    } else if (c.type === "depth-worm") {
      center = "W";
      body = [
        [-2,-1,"▄"],[-1,-1,"▄"],[0,-1,"█"],[1,-1,"▄"],[2,-1,"▄"],
        [-3,0,"≈"],[-2,0,"█"],[-1,0,"▌"],[1,0,"▐"],[2,0,"█"],[3,0,"≈"],[5,0,dp],
        [-2,1,"▀"],[-1,1,"▀"],[0,1,"█"],[1,1,"▀"],[2,1,"▀"],
      ];
    } else if (c.type === "the-choir") {
      center = "C";
      body = [
        [-2,-1,"~"],[-1,-1,"▄"],[0,-1,"▓"],[1,-1,"▄"],[2,-1,"~"],
        [-2,0,"▓"],[-1,0,"▌"],[1,0,"▐"],[2,0,"▓"],[4,0,dp],
        [-2,1,"~"],[-1,1,"▀"],[0,1,"▓"],[1,1,"▀"],[2,1,"~"],
      ];
    } else if (c.type === "decoy") {
      center = "*";
      body = [
        [0,-1,"▄"],
        [-1,0,"("],[1,0,")"],[3,0,dp],
        [0,1,"▀"],
      ];
    } else {
      center = "#";
      body = [
        [-2,-1,"░"],[-1,-1,"▓"],[0,-1,"█"],[1,-1,"▓"],[2,-1,"░"],
        [-2,0,"▓"],[-1,0,"█"],[1,0,"█"],[2,0,"▓"],
        [-2,1,"░"],[-1,1,"▓"],[0,1,"█"],[1,1,"▓"],[2,1,"░"],
      ];
    }

    stampMapBody(body, sx, sy);
    grid[sy][sx] = center;
  }

  // Extraction point
  const ex = Math.round(cx + state.objective.extraction.x / scaleX);
  const ey = Math.round(cy + state.objective.extraction.y / scaleY);
  if (ex >= 1 && ex < cols - 1 && ey >= 1 && ey < rows - 1) {
    grid[ey][ex] = "X";
  }

  // Player — heading vector (3 cells long)
  const radH = (state.player.heading * Math.PI) / 180;
  for (let step = 1; step <= 3; step++) {
    const vx = Math.round(cx + (state.player.x + Math.cos(radH) * step * scaleX * 0.8) / scaleX);
    const vy = Math.round(cy + (state.player.y + Math.sin(radH) * step * scaleY * 0.8) / scaleY);
    if (vx >= 1 && vx < cols - 1 && vy >= 1 && vy < rows - 1 && grid[vy][vx] === " ") {
      grid[vy][vx] = step === 3 ? ">" : ".";
    }
  }
  // Player marker (last, overwrites heading vector base)
  const px = Math.round(cx + state.player.x / scaleX);
  const py = Math.round(cy + state.player.y / scaleY);
  if (px >= 1 && px < cols - 1 && py >= 1 && py < rows - 1) grid[py][px] = "@";

  // Legend line at bottom
  const depthLabel = state.player.depth.toUpperCase().padEnd(9);
  const legend = `@ YOU  <▌S▐> █▌b▐█ <█▌D▐█> ▓▌M▐▓ >▌H▐< ≈█▌W▐█≈  pos(${state.player.x.toFixed(0)},${state.player.y.toFixed(0)}) ${depthLabel} hdg${Math.round(state.player.heading)}`;
  const legendStart = 2;
  legend.slice(0, cols - 4).split("").forEach((ch, i) => {
    if (grid[rows - 1][legendStart + i] === "-") return;
    grid[rows - 1][legendStart + i] = ch;
  });

  return grid.map((row) => row.join("")).join("\n");
}

export function missionStatus(state: GameState) {
  const extractionRange = distanceTo(state.player, state.objective.extraction);
  const heatTag = state.phase === "extraction" ? ` [${state.extractionHeat.toUpperCase()}]` : "";
  const obj = state.objective;

  let objectiveLine: string;
  if (obj.family === "silent-transit") {
    const alertPct = Math.round(state.networkAlertLevel);
    const ceiling = obj.alertCeiling;
    const kills = obj.subsDestroyed + obj.boatsDestroyed;
    objectiveLine = `TRANSIT | ALERT ${alertPct}/${ceiling} | KILLS ${kills} (optional)`;
  } else if (obj.family === "recovery") {
    if (obj.recoveryComplete) {
      objectiveLine = `RECOVERY COMPLETE | EXTRACT NOW`;
    } else if (obj.recoveryProgress > 0) {
      const pct = Math.round((obj.recoveryProgress / obj.recoveryHoldTicks) * 100);
      objectiveLine = `RECOVERING ${pct}% | HOLD POSITION`;
    } else {
      const siteDist = obj.recoverySite ? distanceTo(state.player, obj.recoverySite).toFixed(1) : "??";
      const siteBrg = obj.recoverySite ? Math.round(bearingFrom(state.player, obj.recoverySite)) : 0;
      objectiveLine = `RECOVERY SITE ${siteDist} NM BRG ${siteBrg}`;
    }
  } else {
    objectiveLine = `SUBS ${obj.subsDestroyed}/${obj.requiredSubs} | BOATS ${obj.boatsDestroyed}/${obj.requiredBoats}`;
  }

  // Threat summary
  const activeHostiles = state.contacts.filter((c) => c.alive && c.type !== "obstacle" && c.type !== "decoy");
  const trackingUs = activeHostiles.filter((c) => c.aiState === "firing-solution" || c.aiState === "attack");
  const incomingCount = state.incomingTorpedoes.filter((t) => !t.exploded).length + state.depthCharges.filter((d) => !d.exploded).length;
  const threatParts: string[] = [];
  if (activeHostiles.length > 0) threatParts.push(`${activeHostiles.length} contacts`);
  if (trackingUs.length > 0) threatParts.push(`${trackingUs.length} tracking`);
  if (incomingCount > 0) threatParts.push(`${incomingCount} incoming`);
  const threatLine = threatParts.length > 0 ? threatParts.join(" | ") : "No threats";

  return {
    objectiveLine,
    extractionLine: `EXTRACT ${extractionRange.toFixed(1)} NM | BRG ${Math.round(
      bearingFrom(state.player, state.objective.extraction),
    )}${heatTag}`,
    threatLine,
  };
}
