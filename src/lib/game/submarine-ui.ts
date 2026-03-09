import { distanceTo } from "./engine";
import type { GameState } from "./types";

export interface EnvironmentIntensitySnapshot {
  total: number;
  crush: number;
  proximity: number;
  pursuit: number;
  tier: "calm" | "tense" | "danger" | "critical";
  nearestDist: number;
  nearestType: string;
  pursuers: number;
  highTension: boolean;
  bottomSitting: boolean;
  passiveSonar: boolean;
  barnacleAttached: boolean;
  inVent: boolean;
}

export type ImpactFlashKind = "damage" | "torpedo" | "depthcharge" | "explosion";

export interface CombatBannerState {
  text: string;
  tone: "tracked" | "locked" | "engagement";
}

export interface ThreatGaugeState {
  level: number;
  label: string;
  tone: "clear" | "searched" | "tracked" | "locked" | "engagement";
}

const CARDINAL_DIRECTIONS = [
  "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
  "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
] as const;

export function batteryAttr(battery: number): string {
  if (battery < 20) return "critical";
  if (battery < 45) return "low";
  return "ok";
}

export function hullAttr(hull: number): string {
  if (hull < 15) return "terminal";
  if (hull < 30) return "critical";
  if (hull < 50) return "damaged";
  return "ok";
}

export function stressAttr(stress: number): string {
  if (stress > 80) return "critical";
  if (stress > 60) return "high";
  return "ok";
}

export function monsterAttr(state: GameState): string {
  for (const contact of state.contacts) {
    if (contact.type !== "monster" || !contact.alive) continue;
    if (contact.monsterStage === "approaching" || contact.monsterStage === "striking") return "close";
    if (contact.monsterStage === "stalking") return "near";
  }
  return "none";
}

export function alertAttr(networkAlertLevel: number): string {
  if (networkAlertLevel > 65) return "hot";
  if (networkAlertLevel > 30) return "warm";
  return "cold";
}

export function combatAttr(state: GameState): string {
  let hasAttacker = false;
  let hasFiringSolution = false;
  let hasTracker = false;

  for (const contact of state.contacts) {
    if (!contact.alive || contact.type === "obstacle" || contact.type === "decoy") continue;
    if (contact.aiState === "attack") hasAttacker = true;
    else if (contact.aiState === "firing-solution") hasFiringSolution = true;
    else if (contact.aiState === "track") hasTracker = true;
  }

  for (const contact of state.contacts) {
    if (contact.type !== "monster" || !contact.alive) continue;
    if (contact.monsterStage === "striking") hasAttacker = true;
    else if (contact.monsterStage === "approaching") hasFiringSolution = true;
  }

  if (hasAttacker) return "engagement";
  if (hasFiringSolution) return "locked";
  if (hasTracker) return "tracked";
  return "none";
}

export function depthChargeAttr(state: GameState): string {
  return state.depthCharges.length > 0 ? "active" : "none";
}

export function computeEnvironmentIntensity(state: GameState): EnvironmentIntensitySnapshot {
  let crush = 0;
  if (state.player.depth === "abyss") {
    crush = 0.6 + 0.4 * Math.max(0, 1 - state.player.hull / 100);
  } else if (state.player.depth === "deep") {
    crush = 0.15;
  }

  let proximity = 0;
  let nearestDist = Infinity;
  let nearestType = "";
  for (const contact of state.contacts) {
    if (!contact.alive || contact.type === "obstacle" || contact.type === "decoy") continue;
    const dist = distanceTo(state.player, contact);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestType = contact.type;
    }
  }
  if (nearestDist < 40) {
    const normalizedDistance = 1 - nearestDist / 40;
    proximity = normalizedDistance * normalizedDistance;
  }

  let pursuit = 0;
  let pursuers = 0;
  for (const contact of state.contacts) {
    if (!contact.alive || contact.type === "obstacle" || contact.type === "decoy" || contact.type === "monster") continue;
    if (contact.aiState === "track" || contact.aiState === "firing-solution" || contact.aiState === "attack") {
      pursuers++;
    }
  }
  for (const contact of state.contacts) {
    if (contact.type !== "monster" || !contact.alive) continue;
    if (contact.monsterStage === "striking") pursuers += 3;
    else if (contact.monsterStage === "approaching") pursuers += 2;
    else if (contact.monsterStage === "stalking") pursuers += 1;
  }
  if (pursuers >= 3) pursuit = 1;
  else if (pursuers === 2) pursuit = 0.7;
  else if (pursuers === 1) pursuit = 0.4;
  pursuit = Math.max(pursuit, state.hunt.pressure / 100);

  const total = Math.min(1, crush * 0.35 + proximity * 0.35 + pursuit * 0.3);

  let tier: EnvironmentIntensitySnapshot["tier"] = "calm";
  if (total >= 0.7) tier = "critical";
  else if (total >= 0.4) tier = "danger";
  else if (total >= 0.15) tier = "tense";

  const highTension = state.highTensionTicks > 3 || tier === "critical" || state.depthCharges.length > 0;

  return {
    total, crush, proximity, pursuit, tier, nearestDist, nearestType, pursuers,
    highTension,
    bottomSitting: state.player.bottomSitting,
    passiveSonar: state.player.passiveSonar,
    barnacleAttached: state.player.barnacleCount > 0,
    inVent: !!state.sessionFlags.inVent,
  };
}

export function getProximityTypeLabel(nearestType: string): string {
  switch (nearestType) {
    case "destroyer":
      return "DEST";
    case "submarine":
      return "SUB";
    case "monster":
      return "UNK";
    case "echo-hunter":
      return "ECHO";
    case "depth-worm":
      return "WORM";
    case "the-choir":
      return "CHOIR";
    case "mimic":
      return "MIM";
    case "boat":
      return "BOAT";
    case "frigate":
      return "FRIG";
    case "hunter-killer":
      return "HK";
    case "ambush-sub":
      return "AMBSH";
    case "noisemaker-sub":
      return "NMSUB";
    case "barnacle-swarm":
      return "BARN";
    case "leviathan":
      return "LEVN";
    default:
      return "CONT";
  }
}

export function getImpactFlash(lastCue: GameState["lastCue"], cueNonce: number): ImpactFlashKind | null {
  if (cueNonce <= 0) return null;
  switch (lastCue) {
    case "damage":
      return "damage";
    case "torpedo-incoming":
      return "torpedo";
    case "depth-charge":
      return "depthcharge";
    case "explosion":
      return "explosion";
    case "emergency-blow":
      return "explosion";
    case "collapse":
      return "explosion";
    case "leviathan":
      return "damage";
    default:
      return null;
  }
}

export function getCombatBanner(state: GameState): CombatBannerState | null {
  const hasDepthCharges = state.depthCharges.length > 0;
  const hasAttacker = state.contacts.some(
    (contact) => contact.alive && (contact.aiState === "attack" || (contact.type === "monster" && contact.monsterStage === "striking")),
  );
  const hasFiringSolution = state.contacts.some(
    (contact) => contact.alive && contact.aiState === "firing-solution",
  );

  const leviathanNear = state.contacts.some(
    (c) => c.alive && c.type === "leviathan" && distanceTo(state.player, c) < 30,
  );
  const sonobuoysActive = state.sonobuoys.length > 0;

  if (leviathanNear) return { text: "⚠ LEVIATHAN ⚠", tone: "engagement" };
  if (hasDepthCharges) return { text: "⚠ DEPTH CHARGES ⚠", tone: "engagement" };
  if (hasAttacker) return { text: "⚠ UNDER ATTACK ⚠", tone: "engagement" };
  if (hasFiringSolution) return { text: "⚠ FIRING SOLUTION — EVADE ⚠", tone: "locked" };
  if (state.hunt.stage === "kill") return { text: "⚠ KILL BOX FORMING ⚠", tone: "engagement" };
  if (state.hunt.stage === "contain") return { text: "⚠ HUNT NET TIGHTENING ⚠", tone: "locked" };
  if (state.hunt.stage === "fix") return { text: "⚠ LAST FIX COMPROMISED ⚠", tone: "tracked" };
  if (sonobuoysActive) return { text: "⚠ SONOBUOYS ACTIVE ⚠", tone: "tracked" };
  if (state.player.bottomSitting) return { text: "— BOTTOM SITTING —", tone: "tracked" };
  return null;
}

export function getThreatGaugeState(pursuers: number, pursuit: number): ThreatGaugeState {
  if (pursuit >= 1) return { level: 4, label: "ENG", tone: "engagement" };
  if (pursuit >= 0.7) return { level: 3, label: "LCK", tone: "locked" };
  if (pursuit >= 0.4) return { level: 2, label: "TRK", tone: "tracked" };
  if (pursuit > 0) return { level: 1, label: "SRC", tone: "searched" };
  return { level: 0, label: "CLR", tone: "clear" };
}

export function deriveInputHint(state: GameState): string {
  const { phase, player, contacts, targetId, lockProgress, objective } = state;
  const fireThreshold = state.loadoutMods.torpedoType === "guided" ? 74 : 88;

  if (phase === "complete" || phase === "failed") return "R to restart";

  if (state.crewRoster.members.length > 0) {
    const criticalStation = Object.entries(state.crewRoster.stationStatus).find(([, status]) => status.readiness < 30);
    if (criticalStation) return `${criticalStation[0]} watch failing  -  rotate crew  -  rest someone`;
    if (state.crewRoster.damageControl > 30) return "support needed  -  assign crew to support  -  stabilize damage";
    if (state.crewRoster.commandHeat > 65) return "crew overloaded  -  ease orders  -  rotate the watch";
  }

  const monsterStriking = contacts.some(
    (contact) => contact.type === "monster" && contact.alive && contact.monsterStage === "striking",
  );
  if (monsterStriking) return "quiet  —  knuckle  —  ask about monster";

  const monsterApproaching = contacts.some(
    (contact) => contact.type === "monster" && contact.alive && contact.monsterStage === "approaching",
  );
  if (monsterApproaching) return "flank  —  emergency blow  —  ask about monster";

  const leviathanNear = contacts.some(
    (c) => c.alive && c.type === "leviathan" && distanceTo(player, c) < 50,
  );
  if (leviathanNear) return "evade!  —  the leviathan is near";

  if (player.bottomSitting) return "any key to break bottom-sit";
  if (player.barnacleCount > 0) return "flank or surface to remove barnacles";

  if (player.hull < 30) return "status  —  ask about hull";
  if (player.battery < 25) return "status  —  ask about battery";
  if (state.hunt.stage === "kill" || state.hunt.stage === "contain") return "quiet  —  change depth  —  deploy decoy";

  if (phase === "extraction") return "ask about extraction  —  where";

  if (targetId && lockProgress >= fireThreshold) return "fire  —  lock is ready";
  if (targetId && lockProgress > 0) return `lock settling (${Math.round(lockProgress)}% ${state.lockSolution.weakestAxis ?? ""})  —  hold course`;

  const subsLeft = objective.requiredSubs - objective.subsDestroyed;
  const boatsLeft = objective.requiredBoats - objective.boatsDestroyed;

  if (subsLeft > 0) return "ping  —  lock  —  fire  —  ask about sub";
  if (boatsLeft > 0) return "ping  —  switch to sonar  —  lock  —  fire";

  return "where  —  ask about extraction";
}

export function headingCardinal(heading: number): string {
  const normalizedHeading = ((heading % 360) + 360) % 360;
  return CARDINAL_DIRECTIONS[Math.round(normalizedHeading / 22.5) % CARDINAL_DIRECTIONS.length];
}
