import { parseDialogue } from "./dialogue";
import { defaultUnlockRecord, mergeUnlockRecord } from "./storage";
import type {
  AudioCue,
  Contact,
  ConversationState,
  DepthBand,
  EndingType,
  EnemyAiState,
  ExtractionHeat,
  GameAction,
  GameState,
  HudSnapshot,
  LockStage,
  MissionPhase,
  MonsterStage,
  TerminalEntry,
  UnlockRecord,
} from "./types";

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

const WORLD_LIMIT = 180;
const PING_RANGE = 88;
const PERISCOPE_RANGE = 92;
const TORPEDO_RANGE = 72;
const EXTRACTION_RADIUS = 20;

// ─── 3-D depth mapping (metres below sea surface) ─────────────────────────────
const DEPTH_METRES: Record<DepthBand, number> = {
  surface: 0,
  periscope: -12,
  deep: -80,
  abyss: -250,
};

// Periscope field-of-view (degrees)
const SCOPE_H_FOV = 120;
const SCOPE_V_FOV = 60;

function createRng(seed: number) {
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

function wrapAngle(angle: number) {
  return (angle + 360) % 360;
}

function depthIndex(depth: DepthBand) {
  return DEPTH_ORDER.indexOf(depth);
}

function distanceTo(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function bearingFrom(a: { x: number; y: number }, b: { x: number; y: number }) {
  return wrapAngle((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
}

function relativeBearing(playerHeading: number, bearing: number) {
  return ((bearing - playerHeading + 540) % 360) - 180;
}

function makeEntry(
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

function pushEntry(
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

function setCue(state: GameState, cue: AudioCue) {
  state.lastCue = cue;
  state.lastCueNonce += 1;
}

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

function placeContact(
  rng: () => number,
  id: string,
  type: Contact["type"],
  label: string,
  depth: DepthBand,
  behavior: Contact["behavior"],
  speed: number,
  radiusMin = 45,
  radiusMax = 145,
) {
  const radius = randomBetween(rng, radiusMin, radiusMax);
  const angle = randomBetween(rng, 0, Math.PI * 2);
  return {
    id,
    type,
    label,
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
    heading: randomBetween(rng, 0, 360),
    speed,
    depth,
    alive: true,
    hp: type === "boat" ? 1 : type === "submarine" ? 2 : 99,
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
  } satisfies Contact;
}

function createContacts(seed: number) {
  const rng = createRng(seed);
  return [
    // Submarines: closer spawn for faster first contact
    placeContact(rng, "sub-1", "submarine", "Boreal Echo", "deep", "patrol", 1.1, 30, 90),
    placeContact(rng, "sub-2", "submarine", "Silt Choir", "abyss", "patrol", 0.95, 55, 120),
    // Boat: mid-range surface target
    placeContact(rng, "boat-1", "boat", "Patrol Boat Pale-3", "surface", "surface-run", 1.35, 40, 100),
    // Monsters: one near, one far
    placeContact(rng, "monster-1", "monster", "Unclassified Mass", "abyss", "stalk", 0.7, 50, 130),
    placeContact(rng, "monster-2", "monster", "Unclassified Mass", "deep", "stalk", 0.75, 60, 140),
    // Obstacles: tighter band to force navigation choices
    placeContact(rng, "obstacle-1", "obstacle", "Jagged Reef", "deep", "drift", 0, 18, 70),
    placeContact(rng, "obstacle-2", "obstacle", "Wreck Column", "deep", "drift", 0, 22, 80),
    placeContact(rng, "obstacle-3", "obstacle", "Basalt Needle", "abyss", "drift", 0, 25, 90),
    placeContact(rng, "obstacle-4", "obstacle", "Collapsed Hull", "periscope", "drift", 0, 20, 75),
    placeContact(rng, "obstacle-5", "obstacle", "Stone Shelf", "deep", "drift", 0, 30, 100),
    placeContact(rng, "obstacle-6", "obstacle", "Pressure Ridge", "abyss", "drift", 0, 15, 60),
    placeContact(rng, "obstacle-7", "obstacle", "Sunken Pylon", "deep", "drift", 0, 12, 50),
  ];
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
      "Use A and D to turn, 1 to 3 for speed, [ and ] for depth, TAB to swap view, SPACE to ping, L to lock, F to fire, Q for quiet running.",
    ),
  ];
}

export function createInitialState(seed = Date.now(), unlocks: UnlockRecord = defaultUnlockRecord): GameState {
  const mergedUnlocks = mergeUnlockRecord(unlocks);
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
      noise: 22,
      torpedoes: 4,
      stress: 10,
      quietTicks: 0,
    },
    contacts: createContacts(seed),
    objective: {
      requiredSubs: 2,
      requiredBoats: 1,
      subsDestroyed: 0,
      boatsDestroyed: 0,
      extraction: {
        x: 156,
        y: -138,
      },
    },
    transcript: createTranscript(mergedUnlocks),
    targetId: null,
    lockProgress: 0,
    pingCooldown: 0,
    pingFlash: 0,
    recentPing: 0,
    compromised: false,
    ending: null,
    unlockRecord: mergedUnlocks,
    responseMemory: {},
    sessionFlags: {},
    lastCue: null,
    lastCueNonce: 0,
    conversation: {
      recentTopic: null,
      recentEntity: null,
      lastRuleId: null,
      failureCooldown: 0,
    } satisfies ConversationState,
    extractionHeat: "clean",
    networkAlertLevel: 0,
  };
}

export function getContactSnapshot(state: GameState, contact: Contact): HudSnapshot {
  const distance = distanceTo(state.player, contact);
  const bearing = bearingFrom(state.player, contact);
  const relative = relativeBearing(state.player.heading, bearing);
  const depthDelta = Math.abs(depthIndex(state.player.depth) - depthIndex(contact.depth));
  const periscopeReady = state.player.depth === "periscope" && contact.type === "boat";
  const visibleByPeriscope =
    periscopeReady && distance <= PERISCOPE_RANGE && Math.abs(relative) <= 64 && contact.alive;
  const visibleByRadar =
    state.activeView === "radar" &&
    contact.revealedTicks > 0 &&
    contact.alive &&
    distance <= PING_RANGE &&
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
      ((contact.type === "submarine" && visibleByRadar) || (contact.type === "boat" && visibleByPeriscope)) &&
      distance <= TORPEDO_RANGE,
  };
}

export function getLockStage(state: GameState): LockStage {
  if (!state.targetId) return "none";
  const target = state.contacts.find((c) => c.id === state.targetId);
  if (!target || !target.alive) return "none";
  const snap = getContactSnapshot(state, target);
  if (!snap.visible) return "painted";
  if (state.lockProgress < 50) return "tracked";
  if (state.lockProgress < 100) return "locked";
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
  const velocity = TICK_SPEED[state.player.speed];
  const radians = (state.player.heading * Math.PI) / 180;

  state.player.x = clamp(state.player.x + Math.cos(radians) * velocity, -WORLD_LIMIT, WORLD_LIMIT);
  state.player.y = clamp(state.player.y + Math.sin(radians) * velocity, -WORLD_LIMIT, WORLD_LIMIT);
}

function updateResources(state: GameState) {
  state.player.battery = clamp(
    state.player.battery -
      TICK_BATTERY_DRAIN[state.player.speed] -
      (state.activeView === "periscope" ? 0.012 : 0) -
      (state.player.depth === "abyss" ? 0.018 : 0),
    0,
    100,
  );

  const targetNoise =
    state.player.speed === "silent" ? 12 : state.player.speed === "standard" ? 28 : 55;
  const quietModifier = state.player.quietTicks > 0 ? -10 : 0;
  const pingModifier = state.recentPing > 0 ? 8 : 0;

  state.player.noise = clamp(state.player.noise + (targetNoise + quietModifier + pingModifier - state.player.noise) * 0.35, 0, 100);
  state.player.stress = clamp(
    state.player.stress +
      (state.player.depth === "abyss" ? 0.42 : state.player.depth === "deep" ? 0.12 : -0.18) +
      (state.player.speed === "flank" ? 0.12 : -0.04),
    0,
    100,
  );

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
  for (const contact of state.contacts) {
    if (!contact.alive) {
      continue;
    }

    if (contact.revealedTicks > 0) {
      contact.revealedTicks -= 1;
    }

    const playerDistance = distanceTo(contact, state.player);
    const playerBearing = bearingFrom(contact, state.player);
    let speedMultiplier = 1;

    switch (contact.behavior) {
      case "patrol": {
        // Patrolling submarines adjust heading based on AI state
        if (contact.type === "submarine" && (contact.aiState === "track" || contact.aiState === "firing-solution" || contact.aiState === "attack")) {
          contact.heading = wrapAngle(contact.heading + relativeBearing(contact.heading, playerBearing) * 0.22);
          speedMultiplier = 1.4;
        } else if (contact.type === "submarine" && contact.aiState === "investigate" && contact.lastKnownPlayerX !== null) {
          const investBearing = bearingFrom(contact, { x: contact.lastKnownPlayerX!, y: contact.lastKnownPlayerY! });
          contact.heading = wrapAngle(contact.heading + relativeBearing(contact.heading, investBearing) * 0.14);
          speedMultiplier = 1.2;
        } else {
          contact.heading = wrapAngle(contact.heading + 1.1);
        }
        break;
      }
      case "surface-run":
        contact.heading = wrapAngle(contact.heading - 0.55);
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

        if (stage === "approaching") speedMultiplier = 1.6;
        if (stage === "striking") speedMultiplier = 2.2;
        break;
      }
      default:
        break;
    }

    if (contact.speed > 0) {
      const radians = (contact.heading * Math.PI) / 180;
      contact.x = clamp(contact.x + Math.cos(radians) * contact.speed * speedMultiplier, -WORLD_LIMIT, WORLD_LIMIT);
      contact.y = clamp(contact.y + Math.sin(radians) * contact.speed * speedMultiplier, -WORLD_LIMIT, WORLD_LIMIT);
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
      }
    }

    // First submarine contact beat
    if (contact.type === "submarine" && contact.revealedTicks > 0 && !state.sessionFlags.firstSubContact) {
      state.sessionFlags.firstSubContact = true;
      pushEntry(state, "terminal", "info", `${contact.label} painted on radar. Lock with L, fire with F.`);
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
    } else if (contact.type === "boat") {
      updateBoatDetection(state, contact);
    } else if (contact.type === "monster") {
      updateMonsterStage(state, contact, dist);
    }
  }
}

function updateSubmarineAI(state: GameState, sub: Contact, dist: number, sameDepthZone: boolean) {
  const noiseHigh = state.player.noise > 35;
  const pingNearby = state.recentPing > 0 && dist < 75;
  const veryQuiet = state.player.noise < 12 && state.player.quietTicks > 0;
  const depthDelta = Math.abs(depthIndex(sub.depth) - depthIndex(state.player.depth));
  const depthEvasion = depthDelta > 1;

  // Firing cooldown tick
  if (sub.firingCooldown > 0) sub.firingCooldown -= 1;

  // Build detection confidence from noise and proximity
  if (sameDepthZone && (noiseHigh || pingNearby) && dist < 80) {
    const rise = pingNearby ? 20 : 8;
    sub.detectionConfidence = clamp(sub.detectionConfidence + rise, 0, 100);
    sub.alertLevel = clamp(sub.alertLevel + (pingNearby ? 16 : 5), 0, 100);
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
      setCue(state, "damage");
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
    damagePlayer(state, 10, `Torpedo impact from ${sub.label}. They found us.`, "destroyed");
  }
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
      if (c.type === "submarine" && c.alive) {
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
    }
    if (newStage === "approaching" && !state.sessionFlags.monsterApproaching) {
      state.sessionFlags.monsterApproaching = true;
      state.compromised = true;
      addLoreUnlock(state, "monster-note");
      pushEntry(state, "terminal", "alert", "Unclassified contact closing fast. It has chosen us. Go quiet.");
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

function applyPing(state: GameState) {
  if (state.pingCooldown > 0 || state.phase === "complete" || state.phase === "failed") {
    return;
  }

  // Battery affects effective ping range
  const batteryFactor = state.player.battery < 25 ? 0.65 : state.player.battery < 50 ? 0.82 : 1.0;
  const effectiveRange = PING_RANGE * batteryFactor;

  state.pingCooldown = 14;
  state.pingFlash = 6;
  state.recentPing = 10;

  for (const contact of state.contacts) {
    if (!contact.alive) {
      continue;
    }

    const distance = distanceTo(state.player, contact);
    const depthDelta = Math.abs(depthIndex(state.player.depth) - depthIndex(contact.depth));
    if (distance <= effectiveRange && depthDelta <= 1 && contact.type !== "boat") {
      contact.revealedTicks = contact.type === "monster" ? 4 : 10;
    }
  }

  const rangeNote = batteryFactor < 1.0 ? " Low battery is degrading sonar range." : "";
  pushEntry(state, "terminal", "info", `Sonar ping away. The dark now knows our name a little better.${rangeNote}`);
  setCue(state, "ping");
}

function cycleTarget(state: GameState) {
  const candidates = state.contacts
    .filter((contact) => contact.alive)
    .map((contact) => ({ contact, snapshot: getContactSnapshot(state, contact) }))
    .filter(({ contact, snapshot }) => snapshot.visible && contact.type !== "monster" && contact.type !== "obstacle")
    .sort((left, right) => left.snapshot.distance - right.snapshot.distance);

  if (candidates.length === 0) {
    pushEntry(state, "terminal", "warning", "No valid target picture. Find it properly first.");
    return;
  }

  const currentIndex = candidates.findIndex(({ contact }) => contact.id === state.targetId);
  const nextTarget = candidates[(currentIndex + 1) % candidates.length];

  state.targetId = nextTarget.contact.id;
  state.lockProgress = 24;
  pushEntry(
    state,
    "terminal",
    "info",
    `Tracking ${nextTarget.contact.label}. Hold bearing ${Math.round(nextTarget.snapshot.bearing)} and let the lock settle.`,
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

  const alignmentBonus = Math.abs(snapshot.relativeBearing) <= 18 ? 14 : 7;

  // Battery penalty: low battery degrades lock settle rate
  const batteryFactor = state.player.battery < 25 ? 0.4 : state.player.battery < 45 ? 0.7 : 1.0;

  // Stress drift: high stress causes lock to slip
  const stressDrift = state.player.stress > 75 ? -3 : state.player.stress > 60 ? -1.5 : 0;

  state.lockProgress = clamp(
    state.lockProgress + (alignmentBonus * batteryFactor) + stressDrift - (snapshot.distance > TORPEDO_RANGE ? 5 : 0),
    0,
    100,
  );

  // Emit advisory when lock is stressed
  if (stressDrift < 0 && state.lockProgress > 65 && state.lockProgress < 100 && state.tick % 22 === 0 && !state.sessionFlags.stressLockWarning) {
    state.sessionFlags.stressLockWarning = true;
    pushEntry(state, "terminal", "warning", "Lock drifting — stress is above threshold. Reduce depth or speed.");
  }
}

function damagePlayer(state: GameState, amount: number, cause: string, ending?: EndingType) {
  state.player.hull = clamp(state.player.hull - amount, 0, 100);
  pushEntry(state, "terminal", "alert", cause);
  setCue(state, "damage");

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

function maybeAddNarration(state: GameState) {
  if (state.player.battery < 35 && !state.sessionFlags.lowBattery) {
    state.sessionFlags.lowBattery = true;
    pushEntry(state, "terminal", "warning", "Battery below thirty-five. Sonar range and lock rate are degrading.");
  }

  if (state.player.battery < 20 && !state.sessionFlags.criticalBattery) {
    state.sessionFlags.criticalBattery = true;
    pushEntry(state, "terminal", "alert", "Battery critical. Sonar is compromised. Switch to silent immediately.");
  }

  if (state.player.stress > 70 && !state.sessionFlags.highStress) {
    state.sessionFlags.highStress = true;
    pushEntry(state, "terminal", "warning", "Stress elevated. Lock is drifting. The bolts are beginning to pray.");
  }

  if (state.networkAlertLevel > 50 && !state.sessionFlags.networkAlertHigh) {
    state.sessionFlags.networkAlertHigh = true;
    pushEntry(state, "terminal", "warning", "Enemy network is active. Submarines are more aggressive. Stay quiet.");
  }

  if (
    state.objective.subsDestroyed >= state.objective.requiredSubs &&
    state.objective.boatsDestroyed >= state.objective.requiredBoats &&
    state.phase !== "extraction"
  ) {
    state.phase = "extraction";

    // Compute extraction heat from current alert state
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
    pushEntry(
      state, "terminal", "info",
      `Objectives complete. Break for extraction — ${dist} NM bearing ${Math.round(bearingFrom(state.player, state.objective.extraction))}. ${heatNote}`,
    );
  }
}

function finishMission(state: GameState, phase: MissionPhase, ending: EndingType) {
  state.phase = phase;
  state.ending = ending;

  if (ending) {
    addEndingUnlock(state, ending);
  }

  if (ending === "clean-extraction") {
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
    finishMission(state, "complete", state.compromised ? "compromised-extraction" : "clean-extraction");
  }
}

function resolveDepletion(state: GameState) {
  if (state.player.battery <= 0 && state.phase !== "complete" && state.phase !== "failed") {
    finishMission(state, "failed", "depleted");
  }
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

  if (state.lockProgress < 100) {
    pushEntry(state, "terminal", "warning", "Lock incomplete. The shot would be optimism, not weaponry.");
    return;
  }

  const target = state.contacts.find((contact) => contact.id === state.targetId);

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
  state.player.noise = clamp(state.player.noise + 18, 0, 100);
  target.hp -= 1;
  setCue(state, "launch");

  if (target.hp <= 0) {
    target.alive = false;
    state.targetId = null;
    state.lockProgress = 0;

    if (target.type === "submarine") {
      state.objective.subsDestroyed += 1;
    }

    if (target.type === "boat") {
      state.objective.boatsDestroyed += 1;
      // Sinking the boat quickly (before full detection) reduces network alert
      if (target.detectionTimer < 30) {
        state.networkAlertLevel = clamp(state.networkAlertLevel - 20, 0, 100);
        pushEntry(state, "terminal", "info", `${target.label} silenced before reporting. Network alert reduced.`);
      }
    }

    pushEntry(state, "terminal", "info", `${target.label} broken apart. The water closed over the evidence.`);
    maybeAddNarration(state);
  } else {
    pushEntry(state, "terminal", "warning", `${target.label} damaged but still moving. Finish the conversation.`);
  }
}

function handleTerminalInput(state: GameState, input: string) {
  const trimmed = input.trim();
  if (!trimmed) {
    return;
  }

  pushEntry(state, "captain", "info", `> ${trimmed}`);

  const result = parseDialogue(trimmed, state);
  if (!result) {
    return;
  }

  // Update response memory for anti-repetition cycling
  state.responseMemory[result.ruleId] = (state.responseMemory[result.ruleId] ?? 0) + 1;
  pushEntry(state, "terminal", result.tone, result.response);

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
      applyPing(state);
      break;
    case "SET_VIEW":
      state.activeView = result.action.view;
      break;
    case "SET_DEPTH":
      state.player.depth = result.action.depth;
      break;
    case "SET_SPEED":
      state.player.speed = result.action.speed;
      break;
    case "LOCK_TARGET":
      cycleTarget(state);
      break;
    case "FIRE":
      fireTorpedo(state);
      break;
    case "QUIET":
      state.player.quietTicks = 16;
      break;
    case "SET_SESSION_FLAG":
      state.sessionFlags[result.action.flag] = true;
      break;
    case "UNLOCK_LORE":
      addLoreUnlock(state, result.action.lore);
      break;
  }
}

function stepDepth(current: DepthBand, delta: 1 | -1) {
  const index = depthIndex(current);
  return DEPTH_ORDER[clamp(index + delta, 0, DEPTH_ORDER.length - 1)];
}

function turnPlayer(state: GameState, delta: number) {
  state.player.heading = wrapAngle(state.player.heading + delta);
}

export function gameReducer(state: GameState, action: GameAction): GameState {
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

  if (action.type === "RESTART") {
    return createInitialState(action.seed ?? Date.now(), next.unlockRecord);
  }

  switch (action.type) {
    case "TICK":
      if (next.phase === "complete" || next.phase === "failed") {
        return next;
      }

      next.tick += 1;
      movePlayer(next);
      updateEnemyAI(next);
      moveContacts(next);
      updateResources(next);
      applyPassiveSightings(next);
      updateLock(next);
      resolveHazards(next);
      maybeAddNarration(next);
      resolveVictory(next);
      resolveDepletion(next);
      return next;
    case "TURN":
      turnPlayer(next, action.delta);
      return next;
    case "SET_SPEED":
      next.player.speed = action.speed;
      return next;
    case "STEP_DEPTH":
      next.player.depth = stepDepth(next.player.depth, action.delta);
      return next;
    case "SET_DEPTH":
      next.player.depth = action.depth;
      return next;
    case "SET_VIEW":
      next.activeView = action.view;
      return next;
    case "PING":
      applyPing(next);
      return next;
    case "QUIET":
      next.player.quietTicks = 16;
      pushEntry(next, "terminal", "info", "Quiet running engaged. Move like a rumor.");
      return next;
    case "LOCK_TARGET":
      cycleTarget(next);
      return next;
    case "FIRE":
      fireTorpedo(next);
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
    default:
      return next;
  }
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

  // ── Range rings + sweep — single pass over all cells ──────────────────────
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

  // ── Contact glyphs ─────────────────────────────────────────────────────────
  for (const contact of state.contacts) {
    const snapshot = getContactSnapshot(state, contact);
    if (!contact.alive) continue;
    if (contact.type === "boat") continue; // boats only in periscope view

    const fadedEcho = contact.revealedTicks > 0 && contact.revealedTicks < 4;
    const monsterClose = contact.type === "monster" && snapshot.distance < 25;
    if (!snapshot.visible && !fadedEcho && !monsterClose) continue;

    // Clamp to ring edge if beyond PING_RANGE
    const plotDist = Math.min(snapshot.distance, PING_RANGE * 0.98);
    const [sx, sy] = toScreen(snapshot.relativeBearing, plotDist);
    if (sx < 0 || sx >= cols || sy < 0 || sy >= rows) continue;

    let glyph: string;
    if (contact.id === state.targetId) {
      glyph = state.lockProgress >= 100 ? "@" : "&";
    } else if (contact.type === "submarine") {
      const ai = contact.aiState;
      glyph = ai === "attack" ? "E" : ai === "firing-solution" ? "!" : ai === "track" ? "S" : "s";
    } else if (contact.type === "monster") {
      const stage = contact.monsterStage;
      glyph = stage === "striking" ? "!" : stage === "approaching" ? "?" : "~";
    } else {
      glyph = "#"; // obstacle
    }

    grid[sy][sx] = glyph;

    // Fading echo dots around decaying contacts
    if (fadedEcho && !snapshot.visible) {
      setCell(sx - 1, sy, "·");
      setCell(sx + 1, sy, "·");
    }
  }

  return grid.map((row) => row.join("")).join("\n");
}

// ─── Periscope rendering ───────────────────────────────────────────────────────

export function renderPeriscope(state: GameState, cols = 61, rows = 25): string {
  const cx = Math.floor(cols / 2);
  const cy = Math.floor(rows / 2);

  const grid: string[][] = Array.from({ length: rows }, () => Array(cols).fill(" "));

  const setCell = (x: number, y: number, ch: string) => {
    if (x >= 0 && x < cols && y >= 0 && y < rows) grid[y][x] = ch;
  };

  const playerDepthM = DEPTH_METRES[state.player.depth];
  const canSeeHorizon = state.player.depth === "surface" || state.player.depth === "periscope";

  // ── Horizon row — slightly below centre so more ocean is visible ────────────
  const horizonY = state.player.depth === "surface" ? cy - 2 : cy + 1;

  // ─────────────────────────────────────────────────────────────────────────────
  if (!canSeeHorizon) {
    // Submerged: green-black water columns, no sky
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        const wave = ((x * 0.73 + state.tick * 0.4 + y * 1.9) % 11 + 11) % 11;
        grid[y][x] = wave < 1.5 ? "~" : wave < 2.5 ? "-" : " ";
      }
    }
    // Centred message
    const msg = "[ RAISE TO PERISCOPE DEPTH ]";
    const start = Math.max(0, Math.floor((cols - msg.length) / 2));
    msg.split("").forEach((ch, i) => setCell(start + i, cy, ch));
  } else {
    // ── Sky ──────────────────────────────────────────────────────────────────
    for (let y = 0; y < horizonY; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        // World bearing for this screen column (rotates with player heading)
        const worldBrg =
          (state.player.heading + ((x - cx) / cx) * (SCOPE_H_FOV / 2) + 3600) % 360;
        const bInt = Math.round(worldBrg * 4) & 0xffff;
        const hash = ((bInt * 46337 + y * 7919 + state.seed * 0x9e3779b9) >>> 0) % 1000;
        if (hash < 18) {
          // Star — twinkle slowly
          const period = 3 + (hash % 6);
          const phase = (hash % 3);
          const on = (Math.floor(state.tick / period) + phase) % 3 !== 0;
          if (on) grid[y][x] = hash < 4 ? "*" : ".";
        }
      }
    }

    // Moon — world-fixed position based on seed
    const moonAbsBrg = (state.seed * 137 + 45) % 360;
    const moonRelBrg =
      ((moonAbsBrg - state.player.heading + 360) % 360 + 180) % 360 - 180;
    if (Math.abs(moonRelBrg) < SCOPE_H_FOV / 2 - 8) {
      const moonX = Math.round(cx + (moonRelBrg / (SCOPE_H_FOV / 2)) * cx);
      const moonTopY = Math.max(1, Math.round(horizonY * 0.22));
      const moonGlyph = [" .--.", "/ **\\", "\\--/"];
      moonGlyph.forEach((line, row) =>
        line.split("").forEach((ch, col) => {
          if (ch !== " ") setCell(moonX - 2 + col, moonTopY + row, ch);
        }),
      );
    }

    // ── Horizon line — animated swell ─────────────────────────────────────────
    for (let x = 0; x < cols; x += 1) {
      const swell = Math.round(Math.sin((x * 0.18 + state.tick * 0.35) * Math.PI) * 0.6);
      const hy = clamp(horizonY + swell, 0, rows - 1);
      grid[hy][x] = x % 3 === 0 ? "~" : "_";
    }

    // ── Water surface (rows just below horizon) ───────────────────────────────
    for (let y = horizonY + 1; y < Math.min(horizonY + 6, rows); y += 1) {
      const depth = y - horizonY;
      for (let x = 0; x < cols; x += 1) {
        const wave = ((x * 0.71 + state.tick * 0.45 - depth * 1.7) % 9 + 9) % 9;
        const threshold = Math.max(0, 4.2 - depth * 0.95);
        if (wave < threshold) grid[y][x] = depth === 1 ? "~" : depth <= 3 ? "·" : " ";
      }
    }

    // ── Crosshair ─────────────────────────────────────────────────────────────
    for (let x = 0; x < cols; x += 1) {
      if (Math.abs(x - cx) > 10) {
        const cur = grid[cy][x];
        if (cur === " " || cur === "·" || cur === "~") grid[cy][x] = "-";
      }
    }
    for (let y = 0; y < rows; y += 1) {
      if (Math.abs(y - cy) > 4) {
        const cur = grid[y][cx];
        if (cur === " " || cur === "·") grid[y][cx] = "|";
      }
    }
    setCell(cx, cy, "+");

    // ── Bearing scale along top row ───────────────────────────────────────────
    // Tick every 15° within the 120° FOV
    for (let relBrg = -60; relBrg <= 60; relBrg += 15) {
      const sx = Math.round(cx + (relBrg / 60) * cx);
      const absBrg = (state.player.heading + relBrg + 360) % 360;
      const label = String(Math.round(absBrg)).padStart(3, "0");
      setCell(sx, 0, "|");
      if (sx >= 1 && sx + 1 < cols) {
        label.split("").forEach((ch, i) => setCell(sx - 1 + i, 1, ch));
      }
    }

    // ── 3-D contact projection ────────────────────────────────────────────────
    for (const contact of state.contacts) {
      if (!contact.alive) continue;

      const snapshot = getContactSnapshot(state, contact);

      // Convert relativeBearing to a signed value (−180 … +180)
      const relBrg =
        snapshot.relativeBearing > 180
          ? snapshot.relativeBearing - 360
          : snapshot.relativeBearing;

      // Outside horizontal FOV — skip
      if (Math.abs(relBrg) > SCOPE_H_FOV / 2) continue;

      const contactDepthM = DEPTH_METRES[contact.depth];
      // Positive dz → contact is shallower (higher in view)
      const dz = contactDepthM - playerDepthM;
      const elevDeg =
        (Math.atan2(dz, Math.max(snapshot.distance, 0.1)) * 180) / Math.PI;

      // Screen position
      const sx = Math.round(cx + (relBrg / (SCOPE_H_FOV / 2)) * cx);
      const sy = Math.round(horizonY - (elevDeg / (SCOPE_V_FOV / 2)) * (rows / 2));

      if (contact.type === "boat") {
        if (!snapshot.visible && !contact.seenByPeriscope) continue;
        // Boats on the water surface — always draw at/above horizon
        const drawY = clamp(Math.min(sy, horizonY - 1), 2, horizonY - 1);
        const isTarget = contact.id === state.targetId;
        const isClose = snapshot.distance < 35;

        if (isTarget) {
          ["/^^\\", "\\__/"].forEach((line, row) =>
            line.split("").forEach((ch, col) => setCell(sx - 2 + col, drawY + row, ch)),
          );
        } else if (isClose) {
          ["[~~]", "\\__/"].forEach((line, row) =>
            line.split("").forEach((ch, col) => setCell(sx - 2 + col, drawY + row, ch)),
          );
        } else {
          ["/~\\", "\\_/"].forEach((line, row) =>
            line.split("").forEach((ch, col) => setCell(sx - 1 + col, drawY + row, ch)),
          );
        }
      } else if (contact.type === "submarine") {
        // Subs only show in periscope if they happen to be at periscope/surface depth
        if (!snapshot.visible) continue;
        if (Math.abs(elevDeg) > SCOPE_V_FOV / 2) continue;
        if (sy < 0 || sy >= rows) continue;
        const glyph =
          contact.id === state.targetId
            ? "&"
            : contact.aiState === "attack"
              ? "E"
              : "S";
        setCell(sx, sy, glyph);
      } else if (contact.type === "monster") {
        const stage = contact.monsterStage;
        if (stage === "dormant") continue;

        // Monster disturbs the water; the closer/more advanced, the more prominent
        const disturbSX = clamp(sx, 3, cols - 4);
        const dist = snapshot.distance;

        if (stage === "striking" && dist < 30) {
          // Full surface breach
          const by = horizonY - 1;
          ["~~/\\~~", " /||\\  ", " |  |  "].forEach((line, row) =>
            line
              .split("")
              .forEach((ch, col) => { if (ch !== " ") setCell(disturbSX - 3 + col, by + row, ch); }),
          );
        } else if ((stage === "approaching" || stage === "striking") && dist < 55) {
          const wobble = Math.round(Math.sin(state.tick * 0.22) * 1.5);
          const dy2 = clamp(horizonY + 1 + wobble, horizonY + 1, rows - 1);
          ["~~", "/~"].forEach((line, row) =>
            line.split("").forEach((ch, col) => setCell(disturbSX + col, dy2 + row, ch)),
          );
        } else if (stage === "stalking" && dist < 70) {
          const ry = clamp(horizonY + 1, 0, rows - 1);
          setCell(disturbSX, ry, "~");
          setCell(disturbSX + 1, ry, "~");
        }
      } else if (contact.type === "obstacle") {
        if (contact.depth !== "surface" && contact.depth !== "periscope") continue;
        if (!snapshot.visible) continue;
        if (sy < 0 || sy >= rows) continue;
        setCell(sx, clamp(sy, 2, horizonY - 1), "#");
      }
    }

    // ── Extraction zone marker ────────────────────────────────────────────────
    if (state.phase === "extraction") {
      const edx = state.objective.extraction.x - state.player.x;
      const edy = state.objective.extraction.y - state.player.y;
      const extrBrg = (Math.atan2(edy, edx) * 180) / Math.PI;
      const extrRelBrg =
        ((extrBrg - state.player.heading + 360) % 360 + 180) % 360 - 180;
      if (Math.abs(extrRelBrg) <= SCOPE_H_FOV / 2) {
        const esx = Math.round(cx + (extrRelBrg / (SCOPE_H_FOV / 2)) * cx);
        setCell(esx, horizonY - 1, "^");
        setCell(esx - 1, horizonY - 2, "[");
        setCell(esx, horizonY - 2, "E");
        setCell(esx + 1, horizonY - 2, "]");
      }
    }
  }

  // ── Status line (last row) ────────────────────────────────────────────────
  const hdg = String(Math.round(state.player.heading)).padStart(3, "0");
  const statusLine = `HDG ${hdg}  ${state.player.depth.toUpperCase()}  NOI ${Math.round(state.player.noise)}`;
  const statusStart = Math.max(0, Math.floor((cols - statusLine.length) / 2));
  statusLine.split("").forEach((ch, i) => setCell(statusStart + i, rows - 1, ch));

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
  const stageLabel = lockStage === "fire-ready" ? "FIRE READY" : lockStage === "locked" ? `LOCK ${Math.round(state.lockProgress)}%` : `TRACK ${Math.round(state.lockProgress)}%`;
  return `${contact.label.toUpperCase()} | RNG ${snapshot.distance.toFixed(1)} | BRG ${Math.round(snapshot.bearing)} | ${stageLabel}`;
}

// ─── Debug map rendering ────────────────────────────────────────────────────────
// Top-down 2D view of the entire world. All contacts shown regardless of depth.
// Symbols: @ player, S submarine, B boat, M monster, # obstacle, X extraction
// Depth suffix appended as a trailing char: s=surface p=periscope d=deep a=abyss

export function renderDebugMap(state: GameState, cols = 72, rows = 36): string {
  const WORLD = WORLD_LIMIT; // ±180 units
  const cx = Math.floor(cols / 2);
  const cy = Math.floor(rows / 2);
  // World units per cell (account for 2:1 char aspect ratio)
  const scaleX = (WORLD * 2) / cols;
  const scaleY = (WORLD * 2) / rows;

  const grid: string[][] = Array.from({ length: rows }, () => Array(cols).fill(" "));

  const setCell = (wx: number, wy: number, ch: string) => {
    const sx = Math.round(cx + wx / scaleX);
    const sy = Math.round(cy + wy / scaleY);
    if (sx >= 0 && sx < cols && sy >= 0 && sy < rows) grid[sy][sx] = ch;
  };

  // Border box
  for (let x = 0; x < cols; x++) { grid[0][x] = "-"; grid[rows - 1][x] = "-"; }
  for (let y = 0; y < rows; y++) { grid[y][0] = "|"; grid[y][cols - 1] = "|"; }
  grid[0][0] = "+"; grid[0][cols - 1] = "+"; grid[rows - 1][0] = "+"; grid[rows - 1][cols - 1] = "+";

  // Grid lines at ±90 units (halfway to edge)
  const halfX = Math.round(cx + 90 / scaleX);
  const halfXN = Math.round(cx - 90 / scaleX);
  const halfY = Math.round(cy + 90 / scaleY);
  const halfYN = Math.round(cy - 90 / scaleY);
  for (let x = 1; x < cols - 1; x++) {
    if (grid[halfY][x] === " ") grid[halfY][x] = "·";
    if (grid[halfYN][x] === " ") grid[halfYN][x] = "·";
  }
  for (let y = 1; y < rows - 1; y++) {
    if (grid[y][halfX] === " ") grid[y][halfX] = "·";
    if (grid[y][halfXN] === " ") grid[y][halfXN] = "·";
  }

  const depthChar: Record<DepthBand, string> = { surface: "s", periscope: "p", deep: "d", abyss: "a" };

  // Contacts
  for (const c of state.contacts) {
    if (!c.alive) continue;
    let sym: string;
    if (c.type === "submarine") sym = c.aiState === "attack" ? "E" : "S";
    else if (c.type === "boat") sym = "B";
    else if (c.type === "monster") sym = c.monsterStage === "dormant" ? "m" : "M";
    else sym = "#"; // obstacle
    setCell(c.x, c.y, sym + depthChar[c.depth]);
    // For 2-char contacts shift one left so both chars fit
    const sx = Math.round(cx + c.x / scaleX);
    const sy = Math.round(cy + c.y / scaleY);
    if (sx >= 0 && sx + 1 < cols && sy >= 0 && sy < rows) {
      grid[sy][sx] = sym;
      grid[sy][sx + 1] = depthChar[c.depth];
    }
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
  const legend = `@ YOU  Ss Bb Mm #obs Xext  pos(${state.player.x.toFixed(0)},${state.player.y.toFixed(0)}) ${depthLabel} hdg${Math.round(state.player.heading)}`;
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
  return {
    objectiveLine: `SUBS ${state.objective.subsDestroyed}/${state.objective.requiredSubs} | BOATS ${state.objective.boatsDestroyed}/${state.objective.requiredBoats}`,
    extractionLine: `EXTRACT ${extractionRange.toFixed(1)} NM | BRG ${Math.round(
      bearingFrom(state.player, state.objective.extraction),
    )}${heatTag}`,
  };
}
