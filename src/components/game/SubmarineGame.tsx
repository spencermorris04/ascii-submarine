"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useReducer, useRef, useState } from "react";

import styles from "./SubmarineGame.module.css";
import { useAudioEngine, type EnvironmentIntensity } from "@/lib/game/audio";
import {
  createInitialState,
  gameReducer,
  getContactSnapshot,
  getLockStage,
  missionStatus,
  renderDebugMap,
  renderProximity,
  renderRadar,
  summarizeTarget,
} from "@/lib/game/engine";
import { RadarCanvas } from "./RadarCanvas";
import { SonarCameraCanvas } from "./SonarCameraCanvas";
import { loadUnlockRecord, saveUnlockRecord, loadEldritchMeta, incrementDeathCount, incrementSessionCount } from "@/lib/game/storage";
import { getCorruptionTier, applyCorruptionToRadar, corruptTerminalResponse } from "@/lib/game/campaign/corruption";
import { getZoneTemplate } from "@/lib/game/campaign/zones";
import {
  applyZalgoText,
  applyCharacterBleed,
  generateNarratorLie,
  generateSelfAwareMessage,
  generateFourthWallLog,
  shouldRefuseCommand,
  generateRefusalResponse,
  shouldPossessCursor,
  getPossessionText,
  shouldShowHiddenMessage,
  getHiddenMessage,
  shouldShowPhantom,
  pickPhantomLine,
  shouldStickGauge,
  shouldShowGaugeStatic,
  generateStaticText,
  type GaugeLabel,
} from "@/lib/game/eldritch";
import { distanceTo } from "@/lib/game/engine";
import type { CampaignAction, CampaignState, DepthBand, GameAction, GameState, TerminalEntry } from "@/lib/game/types";
import { CrewPanel } from "./CrewPanel";

const TICK_MS = 280;
const MIN_WIDTH = 900;
const MIN_HEIGHT = 540;

// RightTab type removed — all sections now visible simultaneously

// ─── State-reactive data attribute helpers ─────────────────────────────────────

function batteryAttr(battery: number): string {
  if (battery < 20) return "critical";
  if (battery < 45) return "low";
  return "ok";
}

function hullAttr(hull: number): string {
  if (hull < 15) return "terminal";
  if (hull < 30) return "critical";
  if (hull < 50) return "damaged";
  return "ok";
}

function stressAttr(stress: number): string {
  if (stress > 80) return "critical";
  if (stress > 60) return "high";
  return "ok";
}

function monsterAttr(state: GameState): string {
  for (const c of state.contacts) {
    if (c.type !== "monster" || !c.alive) continue;
    if (c.monsterStage === "approaching" || c.monsterStage === "striking") return "close";
    if (c.monsterStage === "stalking") return "near";
  }
  return "none";
}

function alertAttr(networkAlertLevel: number): string {
  if (networkAlertLevel > 65) return "hot";
  if (networkAlertLevel > 30) return "warm";
  return "cold";
}

// Combat situation — are enemies actively engaging us?
function combatAttr(state: GameState): string {
  let hasAttacker = false;
  let hasFiringSolution = false;
  let hasTracker = false;
  for (const c of state.contacts) {
    if (!c.alive || c.type === "obstacle" || c.type === "decoy") continue;
    if (c.aiState === "attack") hasAttacker = true;
    else if (c.aiState === "firing-solution") hasFiringSolution = true;
    else if (c.aiState === "track") hasTracker = true;
  }
  // Monster stages
  for (const c of state.contacts) {
    if (c.type === "monster" && c.alive) {
      if (c.monsterStage === "striking") hasAttacker = true;
      else if (c.monsterStage === "approaching") hasFiringSolution = true;
    }
  }
  if (hasAttacker) return "engagement";
  if (hasFiringSolution) return "locked";
  if (hasTracker) return "tracked";
  return "none";
}

// Depth charges actively falling?
function depthChargeAttr(state: GameState): string {
  if (state.depthCharges.length > 0) return "active";
  return "none";
}

// ─── Environmental intensity ────────────────────────────────────────────────────
// Composite 0–1 intensity derived from crush depth, proximity, and pursuit.
// Drives global UI effects (vignette, shake, color shift) and audio modulation.

function computeEnvironmentIntensity(state: GameState): EnvironmentIntensity {
  // ── Crush depth pressure ──────────────────────────────────────────
  // Abyss = full crush pressure; deep gets a hint of pressure
  let crush = 0;
  if (state.player.depth === "abyss") {
    // Scale with hull damage at abyss — worse hull = more intense
    crush = 0.6 + 0.4 * Math.max(0, 1 - state.player.hull / 100);
  } else if (state.player.depth === "deep") {
    crush = 0.15;
  }

  // ── Proximity to nearest hostile ──────────────────────────────────
  let proximity = 0;
  let nearestDist = Infinity;
  let nearestType = "";
  for (const c of state.contacts) {
    if (!c.alive) continue;
    if (c.type === "obstacle" || c.type === "decoy") continue;
    const d = distanceTo(state.player, c);
    if (d < nearestDist) {
      nearestDist = d;
      nearestType = c.type;
    }
  }
  if (nearestDist < 40) {
    // 0 at 40 units, 1 at 0 units — inverse square for dramatic ramp
    const norm = 1 - nearestDist / 40;
    proximity = norm * norm;
  }

  // ── Being pursued (enemies in track/attack AI state) ──────────────
  let pursuit = 0;
  let pursuers = 0;
  for (const c of state.contacts) {
    if (!c.alive) continue;
    if (c.type === "obstacle" || c.type === "decoy" || c.type === "monster") continue;
    if (c.aiState === "track" || c.aiState === "firing-solution" || c.aiState === "attack") {
      pursuers++;
    }
  }
  // Monster approaching/striking counts heavily
  for (const c of state.contacts) {
    if (c.type === "monster" && c.alive) {
      if (c.monsterStage === "striking") pursuers += 3;
      else if (c.monsterStage === "approaching") pursuers += 2;
      else if (c.monsterStage === "stalking") pursuers += 1;
    }
  }
  if (pursuers >= 3) pursuit = 1.0;
  else if (pursuers === 2) pursuit = 0.7;
  else if (pursuers === 1) pursuit = 0.4;

  // ── Composite — weighted blend, clamped 0–1 ──────────────────────
  const total = Math.min(1, crush * 0.35 + proximity * 0.35 + pursuit * 0.3);

  // ── Tier ──────────────────────────────────────────────────────────
  let tier: EnvironmentIntensity["tier"] = "calm";
  if (total >= 0.7) tier = "critical";
  else if (total >= 0.4) tier = "danger";
  else if (total >= 0.15) tier = "tense";

  return { total, crush, proximity, pursuit, tier, nearestDist, nearestType, pursuers };
}

// ─── Proximity alarm lamp ────────────────────────────────────────────────────
// Fixed-position pulsing light like a submarine alarm — no layout shift.

function ProximityAlarm({ proximity, nearestDist, nearestType }: { proximity: number; nearestDist: number; nearestType: string }) {
  if (proximity <= 0) return null;

  const alarmClass =
    proximity > 0.5 ? styles.alarmCritical :
    proximity > 0.15 ? styles.alarmWarning :
    styles.alarmCaution;

  const range = nearestDist < 999 ? Math.round(nearestDist) : "—";

  const typeLabel =
    nearestType === "destroyer" ? "DEST" :
    nearestType === "submarine" ? "SUB" :
    nearestType === "monster" ? "UNK" :
    nearestType === "echo-hunter" ? "ECHO" :
    nearestType === "depth-worm" ? "WORM" :
    nearestType === "the-choir" ? "CHOIR" :
    nearestType === "mimic" ? "MIM" :
    nearestType === "boat" ? "BOAT" : "CONT";

  return (
    <div className={`${styles.alarmLamp} ${alarmClass}`}>
      <div className={styles.alarmBulb} />
      <div className={styles.alarmInfo}>
        <span className={styles.alarmRange}>{range}u</span>
        <span className={styles.alarmType}>{typeLabel}</span>
      </div>
      {proximity > 0.5 && <span className={styles.alarmText}>PROXIMITY</span>}
    </div>
  );
}

// ─── Impact flash ───────────────────────────────────────────────────────────────
// Full-screen flash when the sub takes damage — white into red, fast decay.

function ImpactFlash({ lastCue, cueNonce }: { lastCue: GameState["lastCue"]; cueNonce: number }) {
  const flash =
    lastCue === "damage" ? "damage" :
    lastCue === "torpedo-incoming" ? "torpedo" :
    lastCue === "depth-charge" ? "depthcharge" :
    lastCue === "explosion" ? "explosion" :
    null;

  if (!flash || cueNonce <= 0) return null;

  const flashClass =
    flash === "damage" ? styles.impactFlashDamage :
    flash === "torpedo" ? styles.impactFlashTorpedo :
    flash === "depthcharge" ? styles.impactFlashDC :
    styles.impactFlashExplosion;

  return <div key={cueNonce} className={`${styles.impactFlash} ${flashClass}`} />;
}

// ─── Combat alert banner ────────────────────────────────────────────────────────
// Strobing text banner for active combat — "TORPEDO INCOMING" / "DEPTH CHARGES" etc.

function CombatAlertBanner({ state }: { state: GameState }) {
  const hasDC = state.depthCharges.length > 0;
  const hasAttacker = state.contacts.some(c =>
    c.alive && (c.aiState === "attack" || (c.type === "monster" && c.monsterStage === "striking"))
  );
  const hasFiringSolution = state.contacts.some(c =>
    c.alive && c.aiState === "firing-solution"
  );

  if (!hasDC && !hasAttacker && !hasFiringSolution) return null;

  let text = "";
  let bannerClass = styles.combatBannerTracked;

  if (hasDC) {
    text = "⚠ DEPTH CHARGES ⚠";
    bannerClass = styles.combatBannerEngagement;
  } else if (hasAttacker) {
    text = "⚠ UNDER ATTACK ⚠";
    bannerClass = styles.combatBannerEngagement;
  } else if (hasFiringSolution) {
    text = "⚠ FIRING SOLUTION — EVADE ⚠";
    bannerClass = styles.combatBannerLocked;
  }

  return (
    <div className={`${styles.combatBanner} ${bannerClass}`}>
      <span>{text}</span>
    </div>
  );
}

// ─── Hull damage edge vignette ──────────────────────────────────────────────────
// Persistent red edges that intensify as hull drops — always visible when damaged.

function HullDamageVignette({ hull }: { hull: number }) {
  if (hull >= 50) return null;

  // 0 at 50 hull, 1 at 0 hull
  const severity = 1 - hull / 50;
  const opacity = 0.15 + severity * 0.55;

  const vignetteClass =
    hull < 15 ? styles.hullVignetteTerminal :
    hull < 30 ? styles.hullVignetteCritical :
    styles.hullVignetteDamaged;

  return (
    <div
      className={`${styles.hullVignette} ${vignetteClass}`}
      style={{ opacity }}
    />
  );
}

// ─── RWR threat gauge ────────────────────────────────────────────────────────
// Radar Warning Receiver style — shows pursuit/tracking status like a
// fighter jet missile lock indicator. Sits inside the gauge cluster.

function ThreatGauge({ pursuers, pursuit }: { pursuers: number; pursuit: number }) {
  // Threat level: 0 = clear, 1 = searched, 2 = tracked, 3 = locked, 4 = engagement
  let threatLevel = 0;
  let threatLabel = "CLR";
  let threatClass = styles.threatClear;

  if (pursuit >= 1.0) {
    threatLevel = 4; threatLabel = "ENG"; threatClass = styles.threatEngagement;
  } else if (pursuit >= 0.7) {
    threatLevel = 3; threatLabel = "LCK"; threatClass = styles.threatLocked;
  } else if (pursuit >= 0.4) {
    threatLevel = 2; threatLabel = "TRK"; threatClass = styles.threatTracked;
  } else if (pursuit > 0) {
    threatLevel = 1; threatLabel = "SRC"; threatClass = styles.threatSearched;
  }

  return (
    <div className={`${styles.threatGauge} ${threatClass}`}>
      <div className={styles.threatLabel}>RWR</div>
      <div className={styles.threatChevrons}>
        {[1, 2, 3, 4].map((level) => (
          <div
            key={level}
            className={`${styles.threatChevron} ${level <= threatLevel ? styles.threatChevronActive : ""}`}
          />
        ))}
      </div>
      <div className={styles.threatStatus}>
        <span className={styles.threatStatusLabel}>{threatLabel}</span>
        {pursuers > 0 && <span className={styles.threatCount}>×{pursuers}</span>}
      </div>
    </div>
  );
}

function useGameState() {
  return useReducer(gameReducer, undefined, () => createInitialState());
}

// ─── Input hint ────────────────────────────────────────────────────────────────

function deriveInputHint(state: GameState): string {
  const { phase, player, contacts, targetId, lockProgress, objective } = state;

  if (phase === "complete" || phase === "failed") return "R to restart";

  const monsterClose = contacts.some(
    (c) => c.type === "monster" && c.alive && (c.monsterStage === "approaching" || c.monsterStage === "striking"),
  );
  if (monsterClose) return "quiet  —  ask about monster";

  if (player.hull < 30) return "status  —  ask about hull";
  if (player.battery < 25) return "status  —  ask about battery";

  if (phase === "extraction") return "ask about extraction  —  where";

  if (targetId && lockProgress >= 100) return "fire  —  lock is ready";
  if (targetId && lockProgress > 0) return `lock settling (${Math.round(lockProgress)}%)  —  hold course`;

  const subsLeft = objective.requiredSubs - objective.subsDestroyed;
  const boatsLeft = objective.requiredBoats - objective.boatsDestroyed;

  if (subsLeft > 0) return "ping  —  lock  —  fire  —  ask about sub";
  if (boatsLeft > 0) return "ping  —  switch to sonar  —  lock  —  fire";

  return "where  —  ask about extraction";
}

// ─── Sub-components ────────────────────────────────────────────────────────────

interface StatusBlockProps {
  label: string;
  value: string;
  danger?: boolean;
  stuck?: boolean;
  stuckValue?: string;
  staticText?: string | null;
  onUnstick?: () => void;
}

function StatusBlock({ label, value, danger = false, stuck, stuckValue, staticText, onUnstick }: StatusBlockProps) {
  const displayed = stuck && stuckValue != null ? stuckValue : value;
  return (
    <div
      className={`${styles.statusBlock} ${danger ? styles.danger : ""} ${stuck ? styles.gaugeStuck : ""}`}
      onClick={stuck ? onUnstick : undefined}
    >
      <span>{label}</span>
      <strong>{displayed}</strong>
      {staticText && (
        <div className={styles.gaugeStaticOverlay}>{staticText}</div>
      )}
    </div>
  );
}

const DEPTH_METRES: Record<DepthBand, string> = {
  surface: "0 m",
  periscope: "-12 m",
  deep: "-80 m",
  abyss: "-250 m",
};

function DepthGauge({ depth }: { depth: DepthBand }) {
  const bands: { id: DepthBand; label: string }[] = [
    { id: "surface", label: "SRF" },
    { id: "periscope", label: "PRS" },
    { id: "deep", label: "DPS" },
    { id: "abyss", label: "ABS" },
  ];

  return (
    <div className={styles.depthGauge}>
      <div className={styles.depthGaugeTitle}>DEPTH</div>
      <div className={styles.depthGaugeTrack}>
        {bands.map((b) => (
          <div key={b.id} className={`${styles.depthNode} ${depth === b.id ? styles.depthNodeActive : ""}`}>
            <span className={styles.depthNodeArrow}>{depth === b.id ? "▶" : "·"}</span>
            <span className={styles.depthNodeLabel}>{b.label}</span>
            <span className={styles.depthNodeM}>{DEPTH_METRES[b.id]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SensorPanel({
  state,
  targetDetails,
  corruption,
  showMap,
  onToggleMap,
  intensity,
}: {
  state: GameState;
  targetDetails: string;
  corruption: number;
  showMap: boolean;
  onToggleMap: () => void;
  intensity: EnvironmentIntensity;
}) {
  const lockStage = getLockStage(state);
  const lockLabel =
    lockStage === "fire-ready" ? "FIRE READY" :
    lockStage === "locked"     ? `LOCK ${Math.round(state.lockProgress)}%` :
    lockStage === "tracked"    ? `TRACK ${Math.round(state.lockProgress)}%` :
    lockStage === "painted"    ? "PAINTED" : "";

  const preRef = useRef<HTMLPreElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const sonarInsetRef = useRef<HTMLDivElement>(null);
  const [dims, setDims] = useState({ cols: 60, rows: 22 });
  const [canvasDims, setCanvasDims] = useState({ width: 400, height: 300 });
  const [sonarDims, setSonarDims] = useState({ width: 160, height: 120 });

  // Measure text dimensions for map mode
  useLayoutEffect(() => {
    const pre = preRef.current;
    if (!pre || !showMap) return;

    function measure() {
      if (!pre) return;
      const ruler = document.createElement("span");
      ruler.textContent = "M".repeat(20);
      ruler.style.cssText = "position:absolute;left:0;top:0;visibility:hidden;white-space:pre;";
      pre.appendChild(ruler);
      const rr = ruler.getBoundingClientRect();
      pre.removeChild(ruler);

      const charW = rr.width / 20;
      const charH = rr.height;
      if (charW < 0.5 || charH < 1) return;

      const pr = pre.getBoundingClientRect();
      const PAD = 24;
      const cols = Math.max(20, Math.floor((pr.width - PAD) / charW));
      const rows = Math.max(8, Math.floor((pr.height - PAD) / charH));
      setDims((prev) => (prev.cols === cols && prev.rows === rows ? prev : { cols, rows }));
    }

    const ro = new ResizeObserver(measure);
    ro.observe(pre);
    measure();
    return () => ro.disconnect();
  }, [showMap]);

  // Measure container for radar canvas
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || showMap) return;

    function measure() {
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCanvasDims((prev) =>
          prev.width === Math.round(rect.width) && prev.height === Math.round(rect.height)
            ? prev
            : { width: Math.round(rect.width), height: Math.round(rect.height) },
        );
      }
    }

    const ro = new ResizeObserver(measure);
    ro.observe(container);
    measure();
    return () => ro.disconnect();
  }, [showMap]);

  // Measure sonar inset
  useLayoutEffect(() => {
    const inset = sonarInsetRef.current;
    if (!inset || showMap) return;

    function measure() {
      if (!inset) return;
      const rect = inset.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSonarDims((prev) =>
          prev.width === Math.round(rect.width) && prev.height === Math.round(rect.height)
            ? prev
            : { width: Math.round(rect.width), height: Math.round(rect.height) },
        );
      }
    }

    const ro = new ResizeObserver(measure);
    ro.observe(inset);
    measure();
    return () => ro.disconnect();
  }, [showMap]);

  const headingCardinal = (h: number): string => {
    const dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
    return dirs[Math.round(((h % 360) + 360) % 360 / 22.5) % 16];
  };

  const speedIdx = state.player.speed === "silent" ? 0 : state.player.speed === "standard" ? 1 : 2;
  const hdg = Math.round(state.player.heading);
  const compassNeedle = `rotate(${hdg}deg)`;

  return (
    <div className={styles.sensorPanel}>
      <div className={styles.panelHeader}>
        <span>{showMap ? "DEBUG MAP" : "RADAR ARRAY"}</span>
        <span className={styles.panelHeaderRight}>
          {lockLabel ? `${lockLabel}  |  ` : ""}{summarizeTarget(state)}
        </span>
      </div>
      <div className={styles.gaugeCluster}>
        {/* Speed gauge */}
        <div className={styles.gauge}>
          <div className={styles.gaugeLabel}>SPEED</div>
          <div className={styles.gaugeReadout}>{state.player.speed.toUpperCase()}</div>
          <div className={styles.speedBar}>
            {["SLN", "STD", "FLK"].map((s, i) => (
              <span key={s} className={`${styles.speedNotch} ${i <= speedIdx ? styles.speedNotchActive : ""} ${i === 2 && speedIdx === 2 ? styles.speedNotchFlank : ""}`}>{s}</span>
            ))}
          </div>
        </div>

        {/* Coordinates gauge */}
        <div className={styles.gauge}>
          <div className={styles.gaugeLabel}>POSITION</div>
          <div className={styles.coordReadout}>
            <div className={styles.coordAxis}>
              <span className={styles.coordKey}>X</span>
              <span className={styles.coordVal}>{String(Math.round(state.player.x)).padStart(4, "\u2007")}</span>
            </div>
            <div className={styles.coordAxis}>
              <span className={styles.coordKey}>Y</span>
              <span className={styles.coordVal}>{String(Math.round(state.player.y)).padStart(4, "\u2007")}</span>
            </div>
          </div>
        </div>

        {/* Heading compass gauge */}
        <div className={styles.gauge}>
          <div className={styles.gaugeLabel}>HEADING</div>
          <div className={styles.headingReadout}>
            <div className={styles.compassRing}>
              <div className={styles.compassTicks}>
                {["N", "E", "S", "W"].map((d) => (
                  <span key={d} className={styles.compassMark}>{d}</span>
                ))}
              </div>
              <div className={styles.compassNeedle} style={{ transform: compassNeedle }} />
            </div>
            <div className={styles.headingDigital}>
              <span className={styles.headingDeg}>{String(hdg).padStart(3, "0")}°</span>
              <span className={styles.headingCard}>{headingCardinal(state.player.heading)}</span>
            </div>
          </div>
        </div>

        {/* RWR threat gauge */}
        <ThreatGauge pursuers={intensity.pursuers} pursuit={intensity.pursuit} />
      </div>
      {showMap ? (
        <pre ref={preRef} className={`${styles.sensorDisplay} ${styles.debugMapInline}`}>
          {renderDebugMap(state, dims.cols, dims.rows)}
        </pre>
      ) : (
        <div ref={containerRef} className={styles.sensorDisplay}>
          <RadarCanvas state={state} width={canvasDims.width} height={canvasDims.height} corruption={corruption} />
          {/* Sonar camera inset — picture-in-picture */}
          <div ref={sonarInsetRef} className={styles.sonarInset}>
            <SonarCameraCanvas state={state} width={sonarDims.width} height={sonarDims.height} corruption={corruption} />
            <div className={styles.sonarInsetLabel}>X-RAY SONAR</div>
          </div>
        </div>
      )}
      <div className={styles.sensorFooter}>
        <span className={styles.sensorFooterTarget}>{targetDetails}</span>
        <button
          className={showMap ? styles.activeToggle : ""}
          type="button"
          onClick={onToggleMap}
        >
          Map
        </button>
      </div>
    </div>
  );
}

interface EldritchEntry {
  id: string;
  text: string;
  type: "narrator-lie" | "self-aware" | "fourth-wall" | "refusal";
  tick: number;
}

// TerminalPanel removed — merged into OpsPanel above

function OpsPanel({
  state,
  onAction,
  input,
  setInput,
  onSubmit,
  terminalRef,
  corruption,
  eldritchEntries,
  phantomLine,
  hiddenMessages,
  isPossessed,
  stuckGauges,
  gaugeStatic,
  onUnstickGauge,
}: {
  state: GameState;
  onAction: (a: GameAction) => void;
  input: string;
  setInput: (v: string) => void;
  onSubmit: (v: string) => void;
  terminalRef: React.RefObject<HTMLDivElement | null>;
  corruption: number;
  eldritchEntries: EldritchEntry[];
  phantomLine: { entry: TerminalEntry; bottom: number } | null;
  hiddenMessages: { id: string; text: string; top: number; left: number; brightness: number }[];
  isPossessed: boolean;
  stuckGauges: Record<string, string>;
  gaugeStatic: Set<string>;
  onUnstickGauge: (label: string) => void;
}) {
  const mission = missionStatus(state);
  const hint = deriveInputHint(state);
  const [showKeys, setShowKeys] = useState(false);
  const hasCrew = state.crewRoster.members.length > 0;

  // Breathing/bleed classes for eldritch effects
  const breatheClass =
    corruption >= 70 ? styles.eldritchBreatheFast :
    corruption >= 40 ? styles.eldritchBreatheMid :
    corruption >= 20 ? styles.eldritchBreatheSlow : "";

  const bleedClass =
    corruption >= 65 ? styles.eldritchBleedHeavy :
    corruption >= 40 ? styles.eldritchBleedMid :
    corruption >= 20 ? styles.eldritchBleedLight : "";

  // Build merged transcript entries with eldritch injections
  const mergedEntries: { key: string; element: React.ReactNode }[] = [];

  for (const entry of state.transcript) {
    let text = entry.text;
    if (entry.speaker === "terminal" && corruption >= 40) {
      text = corruptTerminalResponse(text, corruption, Math.random);
    }
    if (corruption >= 15) {
      text = applyZalgoText(text, corruption, Math.random);
    }

    mergedEntries.push({
      key: entry.id,
      element: (
        <div className={`${styles.terminalLine} ${styles[entry.speaker]} ${styles[entry.tone]}`}>
          <span className={styles.terminalSpeaker}>{entry.speaker}</span>
          <span>{text}</span>
        </div>
      ),
    });

    for (const e of eldritchEntries) {
      if (e.tick === entry.tick) {
        const styleClass =
          e.type === "narrator-lie" ? styles.narratorLie :
          e.type === "self-aware" ? styles.selfAwareMsg :
          e.type === "fourth-wall" ? styles.fourthWallMsg :
          e.type === "refusal" ? styles.refusalMsg : "";

        const speaker = e.type === "fourth-wall" ? "system" : "terminal";
        const eText = corruption >= 15 ? applyZalgoText(e.text, corruption * 0.5, Math.random) : e.text;

        mergedEntries.push({
          key: e.id,
          element: (
            <div className={`${styles.terminalLine} ${styleClass}`}>
              <span className={styles.terminalSpeaker}>{speaker}</span>
              <span>{eText}</span>
            </div>
          ),
        });
      }
    }
  }

  const lastTick = state.transcript.length > 0 ? state.transcript[state.transcript.length - 1].tick : 0;
  for (const e of eldritchEntries) {
    if (e.tick > lastTick) {
      const styleClass =
        e.type === "narrator-lie" ? styles.narratorLie :
        e.type === "self-aware" ? styles.selfAwareMsg :
        e.type === "fourth-wall" ? styles.fourthWallMsg :
        e.type === "refusal" ? styles.refusalMsg : "";

      const speaker = e.type === "fourth-wall" ? "system" : "terminal";
      mergedEntries.push({
        key: e.id,
        element: (
          <div className={`${styles.terminalLine} ${styleClass}`}>
            <span className={styles.terminalSpeaker}>{speaker}</span>
            <span>{e.text}</span>
          </div>
        ),
      });
    }
  }

  const gaugeProps = (label: string, value: string, danger?: boolean) => ({
    label,
    value,
    danger,
    stuck: label in stuckGauges,
    stuckValue: stuckGauges[label],
    staticText: gaugeStatic.has(label) ? generateStaticText(5, Math.random) : null,
    onUnstick: () => onUnstickGauge(label),
  });

  return (
    <div className={`${styles.opsPanel} ${bleedClass}`}>
      {/* Header */}
      <div className={styles.panelHeader}>
        <span>ORPHEUS TERMINAL</span>
        <span className={styles.panelHeaderRight}>
          {state.phase.toUpperCase()} | {mission.objectiveLine}
        </span>
        <button
          type="button"
          className={styles.keysToggle}
          onClick={() => setShowKeys((v) => !v)}
          title="Keyboard shortcuts"
        >
          ?
        </button>
      </div>

      {/* Vitals strip — compact horizontal row */}
      <div className={styles.vitalsStrip}>
        <StatusBlock {...gaugeProps("Hull", `${Math.round(state.player.hull)}%`, state.player.hull < 35)} />
        <StatusBlock {...gaugeProps("Batt", `${Math.round(state.player.battery)}%`, state.player.battery < 35)} />
        <StatusBlock {...gaugeProps("Noise", `${Math.round(state.player.noise)}`, state.player.noise > 60)} />
        <StatusBlock {...gaugeProps("Stress", `${Math.round(state.player.stress)}`, state.player.stress > 65)} />
        <StatusBlock {...gaugeProps("Torps", `${state.player.torpedoes}`, state.player.torpedoes === 0)} />
        {state.crewRoster.members.length > 0 && (
          <StatusBlock {...gaugeProps(
            "Crew",
            `${state.crewRoster.members.filter(m => m.alive).length}/${state.crewRoster.members.length}`,
            state.crewRoster.members.some(m => !m.alive) || state.crewRoster.members.some(m => m.alive && m.injury > 60),
          )} />
        )}
      </div>

      {/* Intel row — proximity + mission side by side */}
      <div className={styles.intelRow}>
        <pre className={styles.proximityDisplay}>{renderProximity(state)}</pre>
        <div className={styles.missionInfo}>
          <div className={styles.missionLine}>
            <span>OBJ</span> {mission.objectiveLine}
          </div>
          <div className={styles.missionLine}>
            <span>EXT</span> {mission.extractionLine}
          </div>
          <div className={styles.missionLine}>
            <span>TGT</span> {summarizeTarget(state)}
          </div>
          {(state.phase === "complete" || state.phase === "failed") && (
            <div className={styles.endingBanner}>
              <strong>{state.phase === "complete" ? "MISSION ENDS" : "SIGNAL LOST"}</strong>
              <span>{state.ending?.replace(/-/g, " ")}</span>
            </div>
          )}
        </div>
      </div>

      {/* Crew panel (top) + Terminal log + input (bottom) */}
      <div className={hasCrew ? styles.terminalCrewSplit : styles.terminalFull}>
        {hasCrew && <CrewPanel state={state} onAction={onAction} />}
        <div className={styles.terminalBottom}>
          <div className={`${styles.terminalLog} ${breatheClass}`} ref={terminalRef} style={{ position: "relative" }}>
            {mergedEntries.map((m) => (
              <div key={m.key}>{m.element}</div>
            ))}

            {phantomLine && (
              <div
                className={styles.phantomLine}
                style={{ bottom: `${phantomLine.bottom}%` }}
              >
                {phantomLine.entry.speaker}: {phantomLine.entry.text}
              </div>
            )}

            {hiddenMessages.map((hm) => (
              <div
                key={hm.id}
                className={`${styles.hiddenMessage} ${
                  hm.brightness < 0.33 ? styles.hiddenMessageDim :
                  hm.brightness < 0.66 ? styles.hiddenMessageMid :
                  styles.hiddenMessageBright
                }`}
                style={{ top: `${hm.top}%`, left: `${hm.left}%` }}
              >
                {hm.text}
              </div>
            ))}
          </div>
          <div className={styles.controlsRow}>
            <form
              className={styles.terminalForm}
              onSubmit={(e) => {
                e.preventDefault();
                onSubmit(input);
              }}
            >
              <span className={styles.prompt}>&gt;</span>
              <input
                aria-label="Terminal input"
                className={`${styles.terminalInput} ${isPossessed ? styles.terminalInputPossessed : ""}`}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={hint}
              />
            </form>
            <div className={styles.quickControls}>
              <button type="button" onClick={() => onAction({ type: "PING" })}>Ping</button>
              <button type="button" onClick={() => onAction({ type: "LOCK_TARGET" })}>Lock</button>
              <button type="button" onClick={() => onAction({ type: "FIRE" })}>Fire</button>
              <button type="button" onClick={() => onAction({ type: "QUIET" })}>Quiet</button>
            </div>
          </div>
        </div>
      </div>

      {/* Keys overlay */}
      {showKeys && (
        <div className={styles.keysOverlay}>
          <div className={styles.keysOverlayHeader}>
            <span>KEYBOARD SHORTCUTS</span>
            <button type="button" onClick={() => setShowKeys(false)}>X</button>
          </div>
          <div className={styles.keysTab}>
            {[
              ["A / ←", "Turn left"],
              ["D / →", "Turn right"],
              ["1 / 2 / 3", "Silent / Standard / Flank"],
              ["[ / ]", "Depth up / down"],
              ["TAB", "Swap sensor view"],
              ["SPACE", "Sonar ping"],
              ["L", "Lock target"],
              ["F", "Fire torpedo"],
              ["Q", "Quiet running"],
              ["G", "Deploy decoy"],
              ["R", "New run"],
            ].map(([bind, desc]) => (
              <div key={bind} className={styles.keyRow}>
                <span className={styles.keyBind}>{bind}</span>
                <span className={styles.keyDesc}>{desc}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Mission End Overlay ────────────────────────────────────────────────────────

function MissionEndOverlay({
  phase,
  ending,
}: {
  phase: "complete" | "failed";
  ending?: string;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    // Small delay so it doesn't flash before content renders
    const t = setTimeout(() => setVisible(true), 100);
    return () => clearTimeout(t);
  }, []);

  if (!visible) return null;

  const isFail = phase === "failed";

  const failMessages: Record<string, string> = {
    destroyed: "CRITICAL HULL BREACH",
    consumed: "CONTACT LOST — UNKNOWN MASS",
    depleted: "BATTERY COLLAPSE",
    "stress-breakdown": "CREW BREAKDOWN",
  };

  const subtitle = isFail
    ? failMessages[ending ?? ""] ?? "SIGNAL LOST"
    : "MISSION COMPLETE";

  const flavorText = isFail
    ? ending === "consumed"
      ? "No wreckage recovered."
      : ending === "depleted"
      ? "The vessel drifts in silence."
      : "The ocean reclaims its territory."
    : "All objectives achieved. Extraction confirmed.";

  return (
    <div className={`${styles.endOverlay} ${isFail ? styles.endOverlayFail : styles.endOverlayWin}`}>
      <div className={styles.endOverlayScanlines} />
      <div className={styles.endOverlayContent}>
        <div className={`${styles.endOverlayIcon} ${isFail ? styles.endIconFail : styles.endIconWin}`}>
          {isFail ? "✕" : "◆"}
        </div>
        <div className={`${styles.endOverlayTitle} ${isFail ? styles.endTitleFail : styles.endTitleWin}`}>
          {isFail ? "SIGNAL LOST" : "EXTRACTION CONFIRMED"}
        </div>
        <div className={styles.endOverlaySub}>{subtitle}</div>
        <div className={styles.endOverlayFlavor}>{flavorText}</div>
        <div className={styles.endOverlayHint}>Press R to continue</div>
      </div>
      {isFail && <div className={styles.endOverlayStatic} />}
      {!isFail && <div className={styles.endOverlaySweep} />}
    </div>
  );
}

// ─── Main component ────────────────────────────────────────────────────────────

interface SubmarineGameProps {
  campaignState?: CampaignState;
  onCampaignAction?: (a: CampaignAction) => void;
}

export function SubmarineGame({ campaignState, onCampaignAction }: SubmarineGameProps = {}) {
  const isCampaign = !!(campaignState && onCampaignAction);

  // In standalone mode, manage our own state. In campaign mode, use external state.
  const [standaloneState, standaloneDispatch] = useGameState();

  const state: GameState = isCampaign ? campaignState.mission! : standaloneState;

  // Unified dispatch: in campaign mode, wrap game actions as MISSION_ACTION
  const dispatchGameAction = (action: GameAction) => {
    if (isCampaign) {
      onCampaignAction({ type: "MISSION_ACTION", action });
    } else {
      standaloneDispatch(action);
    }
  };

  const [input, setInput] = useState("");
  const [showDebug, setShowDebug] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const hasLoadedUnlocks = useRef(false);
  const terminalRef = useRef<HTMLDivElement | null>(null);
  const envIntensity = computeEnvironmentIntensity(state);
  const { playCue, ensureContext } = useAudioEngine(state.unlockRecord.settings.muted, state, isCampaign ? (campaignState.run?.corruption ?? 0) : 0, envIntensity);

  // ─── Eldritch state ──────────────────────────────────────────────────────────
  const corruption = isCampaign ? (campaignState.run?.corruption ?? 0) : 0;
  const [eldritchEntries, setEldritchEntries] = useState<EldritchEntry[]>([]);
  const [phantomLine, setPhantomLine] = useState<{ entry: TerminalEntry; bottom: number } | null>(null);
  const [hiddenMessages, setHiddenMessages] = useState<{ id: string; text: string; top: number; left: number; brightness: number }[]>([]);
  const [isPossessed, setIsPossessed] = useState(false);
  const [stuckGauges, setStuckGauges] = useState<Record<string, string>>({});
  const [gaugeStatic, setGaugeStatic] = useState<Set<string>>(new Set());
  const [deathCount, setDeathCount] = useState(0);
  const sessionStart = useRef(Date.now());
  const eldritchIdCounter = useRef(0);
  const possessionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load eldritch meta on mount
  useEffect(() => {
    const meta = loadEldritchMeta();
    setDeathCount(meta.deathCount);
    incrementSessionCount();
  }, []);

  // Track deaths
  useEffect(() => {
    if (state.phase === "failed") {
      incrementDeathCount();
      setDeathCount((d) => d + 1);
    }
  }, [state.phase]);

  const nextEldritchId = useCallback(() => {
    eldritchIdCounter.current++;
    return `eldritch-${eldritchIdCounter.current}`;
  }, []);

  // ─── Eldritch tick effects ───────────────────────────────────────────────────
  const eldritchTick = useEffectEvent(() => {
    if (corruption < 15) return;
    const sessionSec = (Date.now() - sessionStart.current) / 1000;

    // Self-awareness messages
    const selfMsg = generateSelfAwareMessage(corruption, deathCount, sessionSec, state.tick, Math.random);
    if (selfMsg) {
      setEldritchEntries((prev) => [...prev, {
        id: nextEldritchId(),
        text: selfMsg,
        type: "self-aware",
        tick: state.tick,
      }]);
    }

    // Fourth-wall logs
    const fwMsg = generateFourthWallLog(corruption, deathCount, sessionSec, Math.random);
    if (fwMsg) {
      setEldritchEntries((prev) => [...prev, {
        id: nextEldritchId(),
        text: fwMsg,
        type: "fourth-wall",
        tick: state.tick,
      }]);
    }

    // Unreliable narrator lies
    const lie = generateNarratorLie(state, corruption, Math.random);
    if (lie) {
      setEldritchEntries((prev) => [...prev, {
        id: nextEldritchId(),
        text: lie.text,
        type: "narrator-lie",
        tick: state.tick,
      }]);
    }

    // Phantom lines
    if (shouldShowPhantom(corruption, Math.random)) {
      const phantom = pickPhantomLine(state.transcript, Math.random);
      if (phantom) {
        setPhantomLine({ entry: phantom, bottom: 20 + Math.random() * 60 });
        setTimeout(() => setPhantomLine(null), 600);
      }
    }

    // Hidden messages
    if (shouldShowHiddenMessage(corruption, Math.random)) {
      const msg = getHiddenMessage(Math.random);
      const id = nextEldritchId();
      setHiddenMessages((prev) => [...prev, {
        id,
        text: msg,
        top: 10 + Math.random() * 70,
        left: 5 + Math.random() * 60,
        brightness: Math.random(),
      }]);
      setTimeout(() => setHiddenMessages((prev) => prev.filter((m) => m.id !== id)), 4000);
    }

    // Cursor possession
    if (!isPossessed && shouldPossessCursor(corruption, Math.random)) {
      const text = getPossessionText(Math.random);
      setIsPossessed(true);
      let i = 0;
      const typeNext = () => {
        if (i < text.length) {
          setInput((prev) => {
            // If user has typed something different, abort possession
            if (prev.length > 0 && !text.startsWith(prev)) {
              setIsPossessed(false);
              return prev;
            }
            return text.slice(0, i + 1);
          });
          i++;
          possessionTimer.current = setTimeout(typeNext, 80 + Math.random() * 120);
        } else {
          // At very high corruption, auto-submit the possessed text
          if (corruption >= 80 && Math.random() < 0.3) {
            setTimeout(() => {
              dispatchGameAction({ type: "TERMINAL_INPUT", input: text });
              setInput("");
              setIsPossessed(false);
            }, 500);
          } else {
            setTimeout(() => setIsPossessed(false), 2000);
          }
        }
      };
      possessionTimer.current = setTimeout(typeNext, 300);
    }

    // Gauge sticking
    const stickLabel = shouldStickGauge(corruption, Math.random);
    if (stickLabel && !(stickLabel in stuckGauges)) {
      const currentValues: Record<GaugeLabel, string> = {
        Hull: `${Math.round(state.player.hull)}%`,
        Battery: `${Math.round(state.player.battery)}%`,
        Noise: `${Math.round(state.player.noise)}`,
        Stress: `${Math.round(state.player.stress)}`,
        Heading: `${Math.round(state.player.heading)}°`,
        Torpedoes: `${state.player.torpedoes}`,
      };
      setStuckGauges((prev) => ({ ...prev, [stickLabel]: currentValues[stickLabel] }));
    }

    // Gauge static
    if (shouldShowGaugeStatic(corruption, Math.random)) {
      const labels: GaugeLabel[] = ["Hull", "Battery", "Noise", "Stress", "Heading", "Torpedoes"];
      const target = labels[Math.floor(Math.random() * labels.length)];
      setGaugeStatic((prev) => new Set(prev).add(target));
      setTimeout(() => setGaugeStatic((prev) => {
        const next = new Set(prev);
        next.delete(target);
        return next;
      }), 400);
    }
  });

  useEffect(() => {
    eldritchTick();
  }, [state.tick]);

  // Clean up possession timer
  useEffect(() => {
    return () => {
      if (possessionTimer.current) clearTimeout(possessionTimer.current);
    };
  }, []);

  const handleUnstickGauge = useCallback((label: string) => {
    setStuckGauges((prev) => {
      const next = { ...prev };
      delete next[label];
      return next;
    });
  }, []);

  // Standalone-only: load/save unlocks
  useEffect(() => {
    if (isCampaign) return;
    standaloneDispatch({ type: "LOAD_UNLOCKS", unlocks: loadUnlockRecord() });
    hasLoadedUnlocks.current = true;
  }, [isCampaign, standaloneDispatch]);

  useEffect(() => {
    if (isCampaign) return;
    if (!hasLoadedUnlocks.current) return;
    saveUnlockRecord(state.unlockRecord);
  }, [isCampaign, state.unlockRecord]);

  // Mission info is now always visible — no tab switch needed

  const tick = useEffectEvent(() => dispatchGameAction({ type: "TICK" }));
  const emitCue = useEffectEvent((cue: GameState["lastCue"]) => void playCue(cue));

  useEffect(() => {
    // Don't tick if mission has ended (campaign reducer handles transitions)
    if (state.phase === "complete" || state.phase === "failed") return;
    const id = window.setInterval(() => tick(), TICK_MS);
    return () => window.clearInterval(id);
  }, [state.phase]);

  useEffect(() => {
    emitCue(state.lastCue);
  }, [state.lastCue, state.lastCueNonce]);

  useEffect(() => {
    requestAnimationFrame(() => {
      const el = terminalRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, [state.transcript.length, state.tick]);

  const handleAction = (action: GameAction) => {
    void ensureContext();
    dispatchGameAction(action);
  };

  const handleKeyboard = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;

    const key = event.key.toLowerCase();

    if (key === "`") {
      setShowMap((v) => !v);
      return;
    }

    if (key === "~") {
      setShowDebug((v) => !v);
      return;
    }

    // TAB no longer toggles views — both radar and sonar camera are always visible

    switch (key) {
      case "a":
      case "arrowleft":
        handleAction({ type: "TURN", delta: -12 });
        break;
      case "d":
      case "arrowright":
        handleAction({ type: "TURN", delta: 12 });
        break;
      case "1":
        handleAction({ type: "SET_SPEED", speed: "silent" });
        break;
      case "2":
        handleAction({ type: "SET_SPEED", speed: "standard" });
        break;
      case "3":
        handleAction({ type: "SET_SPEED", speed: "flank" });
        break;
      case "[":
        handleAction({ type: "STEP_DEPTH", delta: -1 });
        break;
      case "]":
        handleAction({ type: "STEP_DEPTH", delta: 1 });
        break;
      case " ":
        event.preventDefault();
        handleAction({ type: "PING" });
        break;
      case "l":
        handleAction({ type: "LOCK_TARGET" });
        break;
      case "f":
        handleAction({ type: "FIRE" });
        break;
      case "q":
        handleAction({ type: "QUIET" });
        break;
      case "g":
        handleAction({ type: "DEPLOY_DECOY" });
        break;
      case "r":
        if (isCampaign) {
          // In campaign mode, R returns to title after mission ends
          if (state.phase === "complete" || state.phase === "failed") {
            onCampaignAction({ type: "RETURN_TO_TITLE" });
          }
        } else {
          handleAction({ type: "RESTART" });
        }
        break;
      default:
        break;
    }
  });

  useEffect(() => {
    window.addEventListener("keydown", handleKeyboard);
    return () => window.removeEventListener("keydown", handleKeyboard);
  }, []);

  const handleTerminalSubmit = (value: string) => {
    if (!value.trim()) return;
    void ensureContext();

    // Command refusal at high corruption
    if (shouldRefuseCommand(corruption, Math.random)) {
      const refusal = generateRefusalResponse(corruption, Math.random);
      setEldritchEntries((prev) => [...prev, {
        id: nextEldritchId(),
        text: refusal.text,
        type: "refusal",
        tick: state.tick,
      }]);
      setInput("");

      // Sometimes execute a wrong action instead
      if (refusal.wrongAction === "quiet") {
        dispatchGameAction({ type: "QUIET" });
      } else if (refusal.wrongAction === "ping") {
        dispatchGameAction({ type: "PING" });
      }
      return;
    }

    dispatchGameAction({ type: "TERMINAL_INPUT", input: value });
    setInput("");
  };

  const targetDetails = (() => {
    const t = state.targetId ? state.contacts.find((c) => c.id === state.targetId) : null;
    if (!t) return "No target — ping to reveal contacts, then lock.";
    const snap = getContactSnapshot(state, t);
    return `${t.type.toUpperCase()} ${t.label} | RNG ${snap.distance.toFixed(1)} | REL ${Math.round(snap.relativeBearing)}`;
  })();

  return (
    <main className={styles.pageShell}>
      <div className={styles.backgroundGlow} />

      {/* Too-small guard */}
      <div className={styles.tooSmall} aria-hidden>
        <strong>Screen too small</strong>
        <p>
          This game requires at least {MIN_WIDTH}×{MIN_HEIGHT}px.
          <br />
          Resize your window or use a larger display.
        </p>
      </div>

      <div
        className={styles.cockpit}
        data-battery={batteryAttr(state.player.battery)}
        data-hull={hullAttr(state.player.hull)}
        data-stress={stressAttr(state.player.stress)}
        data-monster={monsterAttr(state)}
        data-alert={alertAttr(state.networkAlertLevel)}
        data-combat={combatAttr(state)}
        data-dc={depthChargeAttr(state)}
        data-corruption={isCampaign ? getCorruptionTier(campaignState.run?.corruption ?? 0) : "none"}
        data-intensity={envIntensity.tier}
        data-depth-band={state.player.depth}
      >
        {/* Compact header */}
        <header className={styles.topBar}>
          <div className={styles.topTitle}>
            <span className={styles.kicker}>North Atlantic / Silent Lattice</span>
            <h1>{isCampaign && campaignState.run?.currentZoneId
              ? getZoneTemplate(campaignState.run.currentZoneId).name
              : "ASCII Submarine Hunter"}</h1>
          </div>
          <div className={styles.topMeta}>
            <ProximityAlarm proximity={envIntensity.proximity} nearestDist={envIntensity.nearestDist} nearestType={envIntensity.nearestType} />
            <span className={styles.phaseTag}>{state.phase}</span>
            <button
              className={styles.muteButton}
              type="button"
              onClick={() => handleAction({ type: "SET_MUTED", muted: !state.unlockRecord.settings.muted })}
            >
              {state.unlockRecord.settings.muted ? "Audio Off" : "Audio On"}
            </button>
            <button
              className={styles.muteButton}
              type="button"
              onClick={() => {
                if (isCampaign) {
                  onCampaignAction({ type: "RETURN_TO_TITLE" });
                } else {
                  handleAction({ type: "RESTART" });
                }
              }}
            >
              {isCampaign ? "Abort Mission" : "New Run"}
            </button>
          </div>
        </header>

        {/* 3-column dashboard: depth | sensor | ops */}
        <div className={styles.mainGrid}>
          <DepthGauge depth={state.player.depth} />
          <SensorPanel state={state} targetDetails={targetDetails} corruption={corruption} showMap={showMap} onToggleMap={() => setShowMap((v) => !v)} intensity={envIntensity} />
          <OpsPanel
            state={state}
            onAction={handleAction}
            input={input}
            setInput={setInput}
            onSubmit={handleTerminalSubmit}
            terminalRef={terminalRef}
            corruption={corruption}
            eldritchEntries={eldritchEntries}
            phantomLine={phantomLine}
            hiddenMessages={hiddenMessages}
            isPossessed={isPossessed}
            stuckGauges={stuckGauges}
            gaugeStatic={gaugeStatic}
            onUnstickGauge={handleUnstickGauge}
          />
        </div>
      </div>

      {/* Reactive overlays — always rendered, show/hide based on state */}
      <ImpactFlash lastCue={state.lastCue} cueNonce={state.lastCueNonce} />
      <HullDamageVignette hull={state.player.hull} />
      <CombatAlertBanner state={state} />

      {/* Mission end overlay */}
      {(state.phase === "complete" || state.phase === "failed") && (
        <MissionEndOverlay phase={state.phase} ending={state.ending ?? undefined} />
      )}

      {/* Debug map overlay — toggle with backtick ` */}
      {showDebug && (
        <div className={styles.debugOverlay}>
          <div className={styles.debugHeader}>
            <span>DEBUG MAP  |  S=sub  B=boat  M=monster  #=obs  X=extract  @=you  s/p/d/a=depth</span>
            <button type="button" onClick={() => setShowDebug(false)}>[`] close</button>
          </div>
          <pre className={styles.debugMap}>{renderDebugMap(state)}</pre>
        </div>
      )}
    </main>
  );
}
