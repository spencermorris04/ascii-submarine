"use client";

import { useCallback, useDeferredValue, useEffect, useEffectEvent, useLayoutEffect, useReducer, useRef, useState } from "react";

import styles from "./SubmarineGame.module.css";
import { useAudioEngine, type EnvironmentIntensity, type CuePlayOptions } from "@/lib/game/audio";
import {
  createInitialState,
  gameReducer,
  getContactSnapshot,
  getLockStage,
  missionStatus,
  renderDebugMap,
  summarizeTarget,
} from "@/lib/game/engine";
import { RadarCanvas } from "./RadarCanvas";
import { MapCanvas } from "./MapCanvas";
import { SonarCameraCanvas, XRAY_STYLE_OPTIONS, type XRayStylePreset } from "./SonarCameraCanvas";
import { loadUnlockRecord, saveUnlockRecord, loadEldritchMeta, incrementDeathCount, incrementSessionCount } from "@/lib/game/storage";
import { getCorruptionTier, corruptTerminalResponse } from "@/lib/game/campaign/corruption";
import { getZoneTemplate } from "@/lib/game/campaign/zones";
import {
  applyZalgoText,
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
  generateSonarWhisper,
  getContextHiddenMessage,
  getDriftedGaugeValue,
  type GaugeLabel,
} from "@/lib/game/eldritch";
import type { CampaignAction, CampaignState, DepthBand, GameAction, GameState, TerminalEntry } from "@/lib/game/types";
import { TutorialOverlay } from "./TutorialOverlay";
import { RadarTutorialOverlay } from "./RadarTutorialOverlay";
import {
  getCurrentStep,
  getCurrentTacticalWhy,
  getGhostText,
  getLiveCommandFeedback,
  GUIDED_STEPS,
} from "@/lib/game/tutorial-steps";
import {
  alertAttr,
  batteryAttr,
  combatAttr,
  depthChargeAttr,
  getImpactFlash,
  getProximityTypeLabel,
  hullAttr,
  monsterAttr,
  stressAttr,
  getCombatBanner,
  computeEnvironmentIntensity as computeEnvIntensity,
  deriveInputHint as deriveHint,
  headingCardinal,
} from "@/lib/game/submarine-ui";
import {
  buildTerminalExperience,
  getTerminalSuggestions,
  type TerminalCommandChip,
  type TerminalPromptGroup,
  type TerminalStoryCard,
  type TerminalSuggestion,
} from "@/lib/game/terminal-system";
import { CrewPanel } from "./CrewPanel";
import { SettingsPanel } from "./SettingsPanel";
import termFx from "./TerminalEffects.module.css";

const TICK_MS = 280;
const MIN_WIDTH = 900;
const MIN_HEIGHT = 540;

// RightTab type removed — all sections now visible simultaneously

// ─── State-reactive data attribute helpers ─────────────────────────────────────



// Combat situation — are enemies actively engaging us?

// Depth charges actively falling?

// ─── Environmental intensity ────────────────────────────────────────────────────
// Composite 0–1 intensity derived from crush depth, proximity, and pursuit.
// Drives global UI effects (vignette, shake, color shift) and audio modulation.

// Use the shared computeEnvironmentIntensity from submarine-ui.ts
const computeEnvironmentIntensity = computeEnvIntensity;

// ─── Proximity alarm lamp ────────────────────────────────────────────────────
// Fixed-position pulsing light like a submarine alarm — no layout shift.

function ProximityAlarm({ proximity, nearestDist, nearestType }: { proximity: number; nearestDist: number; nearestType: string }) {
  if (proximity <= 0) return null;

  const alarmClass =
    proximity > 0.5 ? styles.alarmCritical :
    proximity > 0.15 ? styles.alarmWarning :
    styles.alarmCaution;

  const range = nearestDist < 999 ? Math.round(nearestDist) : "—";

  const typeLabel = getProximityTypeLabel(nearestType);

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
  const flash = getImpactFlash(lastCue, cueNonce);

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
  const banner = getCombatBanner(state);
  if (!banner) return null;

  const bannerClass =
    banner.tone === "engagement" ? styles.combatBannerEngagement :
    banner.tone === "locked" ? styles.combatBannerLocked :
    styles.combatBannerTracked;

  return (
    <div className={`${styles.combatBanner} ${bannerClass}`}>
      <span>{banner.text}</span>
    </div>
  );
}

// ─── Hull damage edge vignette ──────────────────────────────────────────────────
// Persistent red edges with SVG crack patterns that grow as hull drops.

function generateCrackPaths(hull: number): string[] {
  if (hull >= 30) return [];
  const cracks: string[] = [];
  const count = hull < 15 ? 6 : 3;
  for (let i = 0; i < count; i++) {
    // Zigzag from edge toward center
    const side = i % 4; // 0=top, 1=right, 2=bottom, 3=left
    const offset = 15 + (i * 23) % 70; // percent along edge
    let x: number, y: number;
    if (side === 0) { x = offset; y = 0; }
    else if (side === 1) { x = 100; y = offset; }
    else if (side === 2) { x = offset; y = 100; }
    else { x = 0; y = offset; }
    const depth = hull < 15 ? 25 + (i * 7) % 20 : 12 + (i * 5) % 10;
    const dx = side === 1 ? -1 : side === 3 ? 1 : (i % 2 ? 0.5 : -0.5);
    const dy = side === 0 ? 1 : side === 2 ? -1 : (i % 2 ? 0.6 : -0.4);
    let path = `M${x} ${y}`;
    for (let s = 1; s <= 4; s++) {
      const jx = (s % 2 === 0 ? 2 : -2) * (1 + i % 3);
      x += dx * depth / 4 + jx;
      y += dy * depth / 4 + (s % 2 ? 1 : -1);
      path += ` L${x.toFixed(1)} ${y.toFixed(1)}`;
    }
    cracks.push(path);
  }
  return cracks;
}

function HullDamageVignette({ hull }: { hull: number }) {
  if (hull >= 50) return null;

  // Continuous severity 0→1 as hull drops 50→0
  const severity = 1 - hull / 50;
  const opacity = 0.15 + severity * 0.55;
  const cracks = generateCrackPaths(hull);

  return (
    <>
      <div
        className={styles.hullVignette}
        style={{
          opacity,
          "--hull-sev": severity,
          boxShadow: `inset 0 0 ${40 + severity * 80}px rgba(255, ${40 + (1 - severity) * 40}, ${20 + (1 - severity) * 30}, ${severity * 0.5})`,
        } as React.CSSProperties}
      />
      {cracks.length > 0 && (
        <svg
          style={{
            position: "fixed", inset: 0, width: "100%", height: "100%",
            pointerEvents: "none", zIndex: 99,
          }}
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          {cracks.map((d, i) => (
            <path
              key={i}
              d={d}
              fill="none"
              stroke={`rgba(255, ${80 + i * 15}, ${40 + i * 10}, ${0.3 + severity * 0.4})`}
              strokeWidth={hull < 15 ? 0.4 : 0.2}
              strokeDasharray="100"
              strokeDashoffset={100 - severity * 100}
              style={{ transition: "stroke-dashoffset 1s ease-out" }}
            />
          ))}
        </svg>
      )}
    </>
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

// Use the shared deriveHint from submarine-ui.ts

// ─── Sub-components ────────────────────────────────────────────────────────────

interface StatusBlockProps {
  label: string;
  value: string;
  danger?: boolean;
  stuck?: boolean;
  stuckValue?: string;
  staticText?: string | null;
  onUnstick?: () => void;
  tutorialHighlight?: boolean;
}

function StatusBlock({ label, value, danger = false, stuck, stuckValue, staticText, onUnstick, tutorialHighlight }: StatusBlockProps) {
  const displayed = stuck && stuckValue != null ? stuckValue : value;
  return (
    <div
      className={`${styles.statusBlock} ${danger ? styles.danger : ""} ${stuck ? styles.gaugeStuck : ""} ${tutorialHighlight ? styles.tutorialGaugeHighlight : ""}`}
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

const XRAY_PRESET_STORAGE_KEY = "ascii-submarine:xray-preset";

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
  const weakestAxis = state.lockSolution.weakestAxis ? ` ${state.lockSolution.weakestAxis.toUpperCase()}` : "";
  const lockLabel =
    lockStage === "fire-ready" ? "FIRE READY" :
    lockStage === "locked"     ? `LOCK ${Math.round(state.lockProgress)}%${weakestAxis}` :
    lockStage === "tracked"    ? `TRACK ${Math.round(state.lockProgress)}%${weakestAxis}` :
    lockStage === "painted"    ? "PAINTED" : "";

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const sonarInsetRef = useRef<HTMLDivElement>(null);
  const [mapDims, setMapDims] = useState({ width: 400, height: 300 });
  const [canvasDims, setCanvasDims] = useState({ width: 400, height: 300 });
  const [sonarDims, setSonarDims] = useState({ width: 160, height: 120 });
  const [xrayPreset, setXrayPreset] = useState<XRayStylePreset>(() => {
    if (typeof window === "undefined") return "survey";
    try {
      const saved = window.localStorage.getItem(XRAY_PRESET_STORAGE_KEY);
      return XRAY_STYLE_OPTIONS.some((option) => option.id === saved)
        ? (saved as XRayStylePreset)
        : "survey";
    } catch {
      return "survey";
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(XRAY_PRESET_STORAGE_KEY, xrayPreset);
    } catch {
      // Ignore storage failures for embedded/sandboxed sessions.
    }
  }, [xrayPreset]);

  const xrayMeta = XRAY_STYLE_OPTIONS.find((option) => option.id === xrayPreset) ?? XRAY_STYLE_OPTIONS[0];

  // Tutorial step — computed once, used for both radar waypoint and overlay
  const tutorialStep = state.tutorialProgress ? getCurrentStep(state) : null;
  const tutorialWaypoint = tutorialStep?.waypointTarget ?? null;

  // Measure map container dimensions
  useLayoutEffect(() => {
    const el = mapContainerRef.current;
    if (!el || !showMap) return;

    function measure() {
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setMapDims((prev) =>
          prev.width === Math.round(rect.width) && prev.height === Math.round(rect.height)
            ? prev
            : { width: Math.round(rect.width), height: Math.round(rect.height) },
        );
      }
    }

    const ro = new ResizeObserver(measure);
    ro.observe(el);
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

  const speedIdx = state.player.speed === "silent" ? 0 : state.player.speed === "standard" ? 1 : 2;
  const hdg = Math.round(state.player.heading);
  const compassNeedle = `rotate(${hdg}deg)`;
  // Low battery dims gauge backlighting
  const gaugeDim = state.player.battery < 20 ? 0.6 : 1;

  return (
    <div className={styles.sensorPanel}>
      <div className={styles.panelHeader}>
        <span>{showMap ? "DEBUG MAP" : "RADAR ARRAY"}</span>
        <span className={styles.panelHeaderRight}>
          {lockLabel ? `${lockLabel}  |  ` : ""}{summarizeTarget(state)}
        </span>
      </div>
      <div className={styles.gaugeCluster} style={{ opacity: gaugeDim, transition: "opacity 400ms ease" }}>
        {/* Speed gauge */}
        <div className={styles.gauge}>
          <div className={styles.gaugeLabel}>SPEED</div>
          <div className={styles.gaugeReadout}>{state.player.speed.toUpperCase()}</div>
          <div className={styles.speedBar}>
            {["SLN", "STD", "FLK"].map((s, i) => (
              <span
                key={s}
                className={`${styles.speedNotch} ${i <= speedIdx ? styles.speedNotchActive : ""} ${i === 2 && speedIdx === 2 ? styles.speedNotchFlank : ""}`}
                style={i <= speedIdx ? { filter: "brightness(1.3)", transition: "filter 300ms ease-out, background 300ms ease-out" } : { transition: "filter 300ms ease-out, background 300ms ease-out" }}
              >{s}</span>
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
              <div className={styles.compassNeedle} style={{ transform: compassNeedle, transition: "transform 250ms ease-out" }} />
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
        <div ref={mapContainerRef} className={styles.sensorDisplay}>
          <MapCanvas state={state} width={mapDims.width} height={mapDims.height} corruption={corruption} />
        </div>
      ) : (
        <div ref={containerRef} className={styles.sensorDisplay}>
          <RadarCanvas state={state} width={canvasDims.width} height={canvasDims.height} corruption={corruption} tutorialWaypoint={tutorialWaypoint} />
          {/* Tutorial overlay on radar */}
          {state.tutorialProgress && tutorialStep && (
            <RadarTutorialOverlay
              tutorialProgress={state.tutorialProgress}
              radarPrompt={(tutorialStep as any)?.radarPrompt ?? null}
              highlightKeys={tutorialStep.highlightKeys}
              totalSteps={GUIDED_STEPS.length}
              isStepComplete={state.tutorialProgress.stepCompletedTick !== null}
              blockedAction={state.tutorialProgress.blockedAction ?? null}
              blockedAtTick={state.tutorialProgress.blockedAtTick ?? 0}
              celebratingSection={state.tutorialProgress.celebratingSection ?? null}
            />
          )}
          {/* Sonar camera inset — picture-in-picture */}
          <div ref={sonarInsetRef} className={styles.sonarInset}>
            <SonarCameraCanvas
              state={state}
              width={sonarDims.width}
              height={sonarDims.height}
              corruption={corruption}
              preset={xrayPreset}
            />
            <div className={styles.sonarInsetHeader}>
              <div className={styles.sonarInsetTitleBlock}>
                <div className={styles.sonarInsetLabel}>X-RAY SONAR</div>
                <div className={styles.sonarInsetPreset}>{xrayMeta.label}</div>
              </div>
            </div>
            <div className={styles.sonarInsetTagline}>{xrayMeta.tagline}</div>
            <div className={styles.sonarPresetStrip}>
              {XRAY_STYLE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`${styles.sonarPresetButton} ${option.id === xrayPreset ? styles.sonarPresetButtonActive : ""}`}
                  onClick={() => setXrayPreset(option.id)}
                  aria-pressed={option.id === xrayPreset}
                  title={option.label}
                >
                  {option.shortLabel}
                </button>
              ))}
            </div>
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

type TerminalDeskView = "bridge" | "world" | "manual";

function TerminalViewTabs({
  active,
  onSelect,
}: {
  active: TerminalDeskView;
  onSelect: (view: TerminalDeskView) => void;
}) {
  const tabs: { id: TerminalDeskView; label: string; detail: string }[] = [
    { id: "bridge", label: "Bridge", detail: "Live command log" },
    { id: "world", label: "World", detail: "Lore and atmosphere" },
    { id: "manual", label: "Manual", detail: "Controls and prompt deck" },
  ];

  return (
    <div className={styles.terminalTabs}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className={`${styles.terminalTab} ${active === tab.id ? styles.terminalTabActive : ""}`}
          onClick={() => onSelect(tab.id)}
        >
          <span>{tab.label}</span>
          <small>{tab.detail}</small>
        </button>
      ))}
    </div>
  );
}

function PromptGroupSection({
  group,
  onCommand,
}: {
  group: TerminalPromptGroup;
  onCommand: (command: string) => void;
}) {
  return (
    <section className={styles.promptGroup}>
      <div className={styles.promptGroupHeader}>
        <strong>{group.title}</strong>
        <span>{group.summary}</span>
      </div>
      <div className={styles.promptChipList}>
        {group.chips.map((chip) => (
          <button key={chip.id} type="button" className={styles.promptChip} onClick={() => onCommand(chip.command)}>
            <span className={styles.promptChipLabel}>{chip.label}</span>
            <span className={styles.promptChipCommand}>{chip.command}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function StoryCardSection({
  card,
  onCommand,
}: {
  card: TerminalStoryCard;
  onCommand: (command: string) => void;
}) {
  return (
    <article className={`${styles.storyCard} ${styles[`storyCard${card.accent[0].toUpperCase()}${card.accent.slice(1)}`]}`}>
      <header className={styles.storyCardHeader}>
        <span className={styles.storyCardKicker}>{card.kicker}</span>
        <strong>{card.title}</strong>
      </header>
      <div className={styles.storyCardBody}>
        {card.body.map((line, index) => (
          <p key={`${card.id}-${index}`}>{line}</p>
        ))}
      </div>
      <div className={styles.storyCardCommands}>
        {card.commands.map((command) => (
          <button key={`${card.id}-${command}`} type="button" className={styles.storyCardCommand} onClick={() => onCommand(command)}>
            {command}
          </button>
        ))}
      </div>
    </article>
  );
}

function TranscriptLine({
  speaker,
  text,
  toneClassName,
  tick,
  animate,
}: {
  speaker: string;
  text: string;
  toneClassName: string;
  tick: number;
  animate?: boolean;
}) {
  // Determine tone border class from toneClassName
  const borderClass =
    toneClassName.includes("Warning") || toneClassName.includes("warning") ? termFx.borderWarning :
    toneClassName.includes("Alert") || toneClassName.includes("alert") ? termFx.borderAlert :
    toneClassName.includes("Mystery") || toneClassName.includes("mystery") ? termFx.borderWhisper :
    "";

  return (
    <div className={`${styles.terminalLine} ${toneClassName} ${borderClass} ${animate !== false ? termFx.entryAnimate : ""}`}>
      <div className={styles.terminalMeta}>
        <span className={styles.terminalSpeaker}>{speaker}</span>
        <span className={`${styles.terminalTick} ${termFx.tickStamp}`}>T+{String(tick).padStart(4, "0")}</span>
      </div>
      <span>{text}</span>
    </div>
  );
}

function SuggestionBar({
  suggestions,
  onCommand,
}: {
  suggestions: TerminalSuggestion[];
  onCommand: (command: string) => void;
}) {
  return (
    <div className={styles.suggestionBar}>
      {suggestions.map((suggestion) => (
        <button key={suggestion.id} type="button" className={styles.suggestionChip} onClick={() => onCommand(suggestion.command)}>
          <span>{suggestion.label}</span>
          <small>{suggestion.command}</small>
        </button>
      ))}
    </div>
  );
}

function ManualShortcutGrid({
  promptGroups,
  onCommand,
}: {
  promptGroups: TerminalPromptGroup[];
  onCommand: (command: string) => void;
}) {
  const keyRows: [string, string][] = [
    ["A / Left", "Turn left"],
    ["D / Right", "Turn right"],
    ["1 / 2 / 3", "Silent / Standard / Flank"],
    ["[ / ]", "Depth up / down"],
    ["Space", "Sonar ping"],
    ["L / F", "Lock / fire"],
    ["Q / G", "Quiet / deploy decoy"],
    ["B / E / K", "Bottom sit / emergency blow / knuckle"],
    ["P / N", "Passive sonar / fire noisemaker"],
    ["Tab", "Autocomplete command suggestion"],
    ["Up / Down", "Terminal command history"],
  ];

  return (
    <div className={styles.manualGrid}>
      <section className={styles.manualCard}>
        <header className={styles.manualCardHeader}>
          <strong>Keyboard Flow</strong>
          <span>Hands on helm, not hidden menus</span>
        </header>
        <div className={styles.keyGrid}>
          {keyRows.map(([bind, desc]) => (
            <div key={bind} className={styles.keyRow}>
              <span className={styles.keyBind}>{bind}</span>
              <span className={styles.keyDesc}>{desc}</span>
            </div>
          ))}
        </div>
      </section>
      <section className={styles.manualCard}>
        <header className={styles.manualCardHeader}>
          <strong>Prompt Deck</strong>
          <span>Click a prompt to run it immediately</span>
        </header>
        <div className={styles.manualPromptDeck}>
          {promptGroups.map((group) => (
            <div key={group.id} className={styles.manualPromptGroup}>
              <span className={styles.manualPromptTitle}>{group.title}</span>
              <div className={styles.manualPromptList}>
                {group.chips.slice(0, 4).map((chip: TerminalCommandChip) => (
                  <button key={chip.id} type="button" className={styles.manualPromptChip} onClick={() => onCommand(chip.command)}>
                    <strong>{chip.label}</strong>
                    <small>{chip.command}</small>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

// TerminalPanel removed - merged into OpsPanel above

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
  onOpenSettings,
  zoneName,
  tutorial,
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
  onOpenSettings: () => void;
  zoneName?: string;
  tutorial?: {
    instruction: string;
    detail: string[];
    highlightKeys?: string[];
    highlightGauge?: string;
    tacticalWhy?: string[];
    totalSteps: number;
    isStepComplete: boolean;
    ghostText?: string;
    blockedAction: string | null;
    blockedAtTick: number;
    celebratingSection: string | null;
    waypointTarget?: "nearest-contact" | "extraction";
  };
}) {
  const mission = missionStatus(state);
  const hint = deriveHint(state);
  const [activeView, setActiveView] = useState<TerminalDeskView>("bridge");
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [historyDraft, setHistoryDraft] = useState("");
  const hasCrew = state.crewRoster.members.length > 0;
  const deferredInput = useDeferredValue(input);
  const terminalExperience = buildTerminalExperience(state, { zoneName });
  const suggestions = getTerminalSuggestions(deferredInput, terminalExperience.promptGroups, 6);
  const tutorialCommandFeedback = tutorial && state.tutorialProgress?.mode === "guided"
    ? getLiveCommandFeedback(state, input)
    : null;
  const activeTutorialFeedback = input.trim().length > 0
    ? tutorialCommandFeedback && !tutorialCommandFeedback.valid
      ? tutorialCommandFeedback
      : null
    : state.tutorialProgress?.commandFeedback ?? null;
  const tutorialGhostPreview = input.trim().length > 0 &&
      tutorialCommandFeedback &&
      !tutorialCommandFeedback.valid &&
      tutorialCommandFeedback.ghostText
    ? `${input}${tutorialCommandFeedback.ghostText}`
    : null;

  const breatheClass =
    corruption >= 70 ? styles.eldritchBreatheFast :
    corruption >= 40 ? styles.eldritchBreatheMid :
    corruption >= 20 ? styles.eldritchBreatheSlow : "";

  const bleedClass =
    corruption >= 65 ? styles.eldritchBleedHeavy :
    corruption >= 40 ? styles.eldritchBleedMid :
    corruption >= 20 ? styles.eldritchBleedLight : "";

  const runTerminalCommand = useCallback((command: string) => {
    const trimmed = command.trim();
    if (!trimmed) return;

    setCommandHistory((prev) => {
      const next = prev[prev.length - 1] === trimmed ? prev : [...prev, trimmed];
      return next.slice(-24);
    });
    setHistoryIndex(-1);
    setHistoryDraft("");
    onSubmit(trimmed);
  }, [onSubmit]);

  const handleInputChange = (nextValue: string) => {
    if (historyIndex !== -1) {
      setHistoryIndex(-1);
      setHistoryDraft("");
    }
    setInput(nextValue);
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Tab" && suggestions[0]) {
      event.preventDefault();
      setInput(suggestions[0].command);
      setHistoryIndex(-1);
      return;
    }

    if (event.key === "ArrowUp") {
      if (commandHistory.length === 0) return;
      event.preventDefault();
      const nextIndex = historyIndex === -1 ? commandHistory.length - 1 : Math.max(0, historyIndex - 1);
      if (historyIndex === -1) {
        setHistoryDraft(input);
      }
      setHistoryIndex(nextIndex);
      setInput(commandHistory[nextIndex]);
      return;
    }

    if (event.key === "ArrowDown") {
      if (historyIndex === -1) return;
      event.preventDefault();
      const nextIndex = historyIndex + 1;
      if (nextIndex >= commandHistory.length) {
        setHistoryIndex(-1);
        setInput(historyDraft);
        setHistoryDraft("");
        return;
      }
      setHistoryIndex(nextIndex);
      setInput(commandHistory[nextIndex]);
      return;
    }

    if (event.key === "Escape" && input.length > 0) {
      event.preventDefault();
      setHistoryIndex(-1);
      setHistoryDraft("");
      setInput("");
    }
  };

  const mergedEntries: { key: string; element: React.ReactNode }[] = [];

  for (const entry of state.transcript) {
    let text = entry.text;
    if (!state.unlockRecord.settings.softenCorruption) {
      if (entry.speaker === "terminal" && corruption >= 40) {
        text = corruptTerminalResponse(text, corruption, Math.random);
      }
      if (corruption >= 15) {
        text = applyZalgoText(text, corruption, Math.random);
      }
    }

    mergedEntries.push({
      key: entry.id,
      element: (
        <TranscriptLine
          speaker={entry.speaker}
          text={text}
          toneClassName={`${styles[entry.speaker]} ${styles[entry.tone]}`}
          tick={entry.tick}
        />
      ),
    });

    for (const e of eldritchEntries) {
      if (e.tick === entry.tick) {
        const styleClass =
          e.type === "narrator-lie" ? styles.narratorLie :
          e.type === "self-aware" ? styles.selfAwareMsg :
          e.type === "fourth-wall" ? styles.fourthWallMsg :
          styles.refusalMsg;

        const speaker = e.type === "fourth-wall" ? "system" : "terminal";
        const eText = corruption >= 15 && !state.unlockRecord.settings.softenCorruption ? applyZalgoText(e.text, corruption * 0.5, Math.random) : e.text;

        mergedEntries.push({
          key: e.id,
          element: <TranscriptLine speaker={speaker} text={eText} toneClassName={styleClass} tick={e.tick} />,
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
        styles.refusalMsg;

      const speaker = e.type === "fourth-wall" ? "system" : "terminal";
      mergedEntries.push({
        key: e.id,
        element: <TranscriptLine speaker={speaker} text={e.text} toneClassName={styleClass} tick={e.tick} />,
      });
    }
  }

  const lockStageOps = getLockStage(state);
  const fireLabel = lockStageOps === "fire-ready" ? "FIRE \u25cf"
    : lockStageOps === "locked" || lockStageOps === "tracked" ? `Fire ${Math.round(state.lockProgress)}%`
    : "Fire";
  const fireLocking = lockStageOps === "locked" || lockStageOps === "tracked";
  const fireLocked = lockStageOps === "fire-ready";

  const tutorialHighlightGauge = tutorial?.highlightGauge ?? null;
  const gaugeProps = (label: string, value: string, danger?: boolean) => ({
    label,
    value,
    danger,
    stuck: label in stuckGauges,
    stuckValue: stuckGauges[label],
    staticText: gaugeStatic.has(label) ? generateStaticText(5, Math.random) : null,
    onUnstick: () => onUnstickGauge(label),
    tutorialHighlight: tutorialHighlightGauge === label,
  });

  return (
    <div className={`${styles.opsPanel} ${bleedClass}`}>
      <div className={styles.panelHeader}>
        <span>ORPHEUS TERMINAL</span>
        <span className={styles.panelHeaderRight}>
          {(zoneName ?? state.phase).toUpperCase()} | {mission.objectiveLine}
        </span>
      </div>
      <TerminalViewTabs active={activeView} onSelect={setActiveView} />

      {/* Tutorial overlay */}
      {state.tutorialProgress && tutorial && (
        <TutorialOverlay
          tutorialProgress={state.tutorialProgress}
          currentInstruction={tutorial.instruction}
          currentDetail={tutorial.detail}
          highlightKeys={tutorial.highlightKeys}
          highlightGauge={tutorial.highlightGauge}
          tacticalWhy={tutorial.tacticalWhy}
          totalSteps={tutorial.totalSteps}
          isStepComplete={tutorial.isStepComplete}
          blockedAction={tutorial.blockedAction}
          blockedAtTick={tutorial.blockedAtTick}
          celebratingSection={tutorial.celebratingSection}
        />
      )}

      <div className={styles.vitalsStrip}>
        <StatusBlock {...gaugeProps("Hull", `${Math.round(state.player.hull)}%`, state.player.hull < 35)} />
        <StatusBlock {...gaugeProps("Batt", `${Math.round(state.player.battery)}%`, state.player.battery < 35)} />
        <StatusBlock {...gaugeProps("Noise", `${Math.round(state.player.noise)}`, state.player.noise > 60)} />
        {state.crewRoster.members.length > 0 && <StatusBlock {...gaugeProps("Stress", `${Math.round(state.player.stress)}`, state.player.stress > 65)} />}
        <StatusBlock {...gaugeProps("Torps", `${state.player.torpedoes}`, state.player.torpedoes === 0)} />
        {state.player.noisemakerTorpedoes > 0 && <StatusBlock {...gaugeProps("NM", `${state.player.noisemakerTorpedoes}`)} />}
        {state.player.passiveSonar && <StatusBlock {...gaugeProps("Mode", "PASSIVE")} />}
        {state.crewRoster.members.length > 0 && (
          <StatusBlock
            {...gaugeProps(
              "Crew",
              `${state.crewRoster.members.filter((member) => member.alive).length}/${state.crewRoster.members.length}`,
              state.crewRoster.members.some((member) => !member.alive || (member.alive && member.injury > 60)),
            )}
          />
        )}
      </div>

      <div className={styles.intelRow}>
          <div className={styles.missionLine}>
            <span>OBJ</span> {mission.objectiveLine}
          </div>
          <div className={styles.missionLine}>
            <span>EXT</span> {mission.extractionLine}
          </div>
          <div className={styles.missionLine}>
            <span>THR</span> {mission.threatLine}
          </div>
          {(state.phase === "complete" || state.phase === "failed") && (
            <div className={styles.endingBanner}>
              <strong>{state.phase === "complete" ? "MISSION ENDS" : "SIGNAL LOST"}</strong>
              <span>{state.ending?.replace(/-/g, " ")}</span>
            </div>
          )}
      </div>

      <div className={hasCrew ? styles.terminalCrewSplit : styles.terminalFull}>
        {hasCrew && <CrewPanel state={state} onAction={onAction} />}
        <div className={styles.terminalBottom}>
          <div className={styles.terminalWorkspace}>
            <aside className={styles.terminalSidebar}>
              {terminalExperience.promptGroups.map((group) => (
                <PromptGroupSection key={group.id} group={group} onCommand={runTerminalCommand} />
              ))}
            </aside>
            <div className={styles.terminalViewport}>
              {activeView === "bridge" && (
                <div className={`${styles.terminalLog} ${breatheClass}`} ref={terminalRef} style={{ position: "relative" }}>
                  {mergedEntries.map((entry) => (
                    <div key={entry.key}>{entry.element}</div>
                  ))}

                  {phantomLine && (
                    <div className={styles.phantomLine} style={{ bottom: `${phantomLine.bottom}%` }}>
                      {phantomLine.entry.speaker}: {phantomLine.entry.text}
                    </div>
                  )}

                  {hiddenMessages.map((message) => (
                    <div
                      key={message.id}
                      className={`${styles.hiddenMessage} ${
                        message.brightness < 0.33 ? styles.hiddenMessageDim :
                        message.brightness < 0.66 ? styles.hiddenMessageMid :
                        styles.hiddenMessageBright
                      }`}
                      style={{ top: `${message.top}%`, left: `${message.left}%` }}
                    >
                      {message.text}
                    </div>
                  ))}
                </div>
              )}
              {activeView === "world" && (
                <div className={styles.worldDeck}>
                  {terminalExperience.storyCards.map((card) => (
                    <StoryCardSection key={card.id} card={card} onCommand={runTerminalCommand} />
                  ))}
                </div>
              )}
              {activeView === "manual" && (
                <ManualShortcutGrid promptGroups={terminalExperience.promptGroups} onCommand={runTerminalCommand} />
              )}
            </div>
          </div>
          <div className={styles.controlsDock}>
            <div className={styles.controlsRow}>
              <form
                className={styles.terminalForm}
                onSubmit={(event) => {
                  event.preventDefault();
                  runTerminalCommand(input);
                }}
              >
                <span className={styles.prompt}>&gt;</span>
                <input
                  aria-label="Terminal input"
                  className={`${styles.terminalInput} ${isPossessed ? styles.terminalInputPossessed : ""} ${tutorial?.ghostText ? styles.terminalGhostText : ""}`}
                  value={input}
                  onChange={(event) => handleInputChange(event.target.value)}
                  onKeyDown={handleInputKeyDown}
                  placeholder={tutorial?.ghostText ?? hint}
                />
              </form>
              <div className={styles.quickControls}>
                {(() => {
                  // Tutorial button styling: highlight allowed, dim blocked
                  const isTutorial = !!tutorial && state.tutorialProgress?.mode === "guided";
                  const allowedActions = isTutorial && tutorial ? (tutorial as { highlightKeys?: string[] }) : null;
                  const isBlocked = tutorial?.blockedAction;
                  const blockedRecent = isBlocked && tutorial?.blockedAtTick === state.tick;

                  function btnClass(actionType: string, keys?: string[]): string {
                    if (!isTutorial || !tutorial) return "";
                    // Check if this button's action matches highlightKeys
                    const isHighlightedByKey = tutorial.highlightKeys?.some((k) =>
                      keys?.includes(k),
                    );
                    if (isHighlightedByKey) return styles.tutorialHighlight;
                    // If tutorial has restricted actions and this isn't one, dim it
                    if (state.tutorialProgress?.mode === "guided") {
                      const step = getCurrentStep(state);
                      if (step && step.allowedActions !== "all") {
                        const allowed = step.allowedActions as string[];
                        if (!allowed.includes(actionType)) return styles.tutorialDimmed;
                      }
                    }
                    return "";
                  }

                  function blockedClass(actionType: string): string {
                    if (!blockedRecent) return "";
                    if (tutorial?.blockedAction === actionType) return styles.tutorialBlocked;
                    return "";
                  }

                  return (
                    <>
                      <button type="button" className={`${btnClass("PING", ["space"])} ${blockedClass("PING")}`} onClick={() => onAction({ type: "PING" })} disabled={state.player.passiveSonar}>Ping</button>
                      <button type="button" className={`${btnClass("LOCK_TARGET", ["l"])} ${blockedClass("LOCK_TARGET")}`} onClick={() => onAction({ type: "LOCK_TARGET" })}>Lock</button>
                      <button type="button" className={`${btnClass("FIRE", ["f"])} ${blockedClass("FIRE")}`} onClick={() => onAction({ type: "FIRE" })} data-locking={fireLocking || undefined} data-locked={fireLocked || undefined}>{fireLabel}</button>
                      <button type="button" className={`${btnClass("QUIET", ["q"])} ${blockedClass("QUIET")}`} onClick={() => onAction({ type: "QUIET" })}>Quiet</button>
                      <button type="button" className={`${btnClass("KNUCKLE_TURN")} ${blockedClass("KNUCKLE_TURN")}`} onClick={() => onAction({ type: "KNUCKLE_TURN" })}>Knuckle</button>
                      <button
                        type="button"
                        onClick={() => onAction({ type: "TOGGLE_PASSIVE_SONAR" })}
                        className={`${state.player.passiveSonar ? styles.activeToggle : ""} ${btnClass("TOGGLE_PASSIVE_SONAR")} ${blockedClass("TOGGLE_PASSIVE_SONAR")}`}
                      >
                        Passive
                      </button>
                      <button type="button" className={styles.gearBtn} onClick={onOpenSettings} title="Settings">
                        &#9881;
                      </button>
                    </>
                  );
                })()}
              </div>
            </div>
            {tutorial && state.tutorialProgress?.mode === "guided" && (activeTutorialFeedback?.hint || tutorialGhostPreview || tutorial.ghostText) && (
              <div className={styles.tutorialCommandRail}>
                {activeTutorialFeedback?.hint && (
                  <div className={styles.tutorialCommandHint}>
                    {activeTutorialFeedback.hint}
                  </div>
                )}
                {(tutorialGhostPreview || (input.trim().length === 0 ? tutorial.ghostText : null)) && (
                  <div className={styles.tutorialCommandGhost}>
                    {tutorialGhostPreview ?? tutorial.ghostText}
                  </div>
                )}
              </div>
            )}
            <SuggestionBar suggestions={suggestions} onCommand={runTerminalCommand} />
          </div>
        </div>
      </div>
    </div>
  );
}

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
  const [showHelp, setShowHelp] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [paused, setPaused] = useState(false);
  const hasLoadedUnlocks = useRef(false);
  const terminalRef = useRef<HTMLDivElement | null>(null);
  const envIntensity = computeEnvironmentIntensity(state);
  const { playCue, ensureContext } = useAudioEngine(state.unlockRecord.settings.muted, state, isCampaign ? (campaignState.run?.corruption ?? 0) : 0, envIntensity, paused);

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
  const softenCorruption = state.unlockRecord.settings.softenCorruption;
  const eldritchTick = useEffectEvent(() => {
    if (corruption < 15 || softenCorruption) return;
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

    // Hidden messages (context-aware)
    if (shouldShowHiddenMessage(corruption, Math.random)) {
      const contactCount = state.contacts.filter((c) => c.alive).length;
      const crewCount = state.crewRoster?.members?.length ?? 0;
      const msg = getContextHiddenMessage(state.player.depth, contactCount, crewCount, Math.random);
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

    // Sonar whisper — faint messages from the deep
    const whisper = generateSonarWhisper(corruption, Math.random);
    if (whisper) {
      setEldritchEntries((prev) => [...prev, {
        id: nextEldritchId(),
        text: whisper,
        type: "self-aware",
        tick: state.tick,
      }]);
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

  // Compute spatial options for cues that originate from a world-space source.
  // This gives depth-charge booms, torpedo whines, and contact blips directionality.
  const computeSpatialOptions = useEffectEvent((cue: GameState["lastCue"]): CuePlayOptions | undefined => {
    if (!cue) return undefined;
    const SPATIAL_CUES = new Set(["depth-charge", "explosion", "torpedo-incoming", "contact-new", "sonobuoy", "collapse", "leviathan", "barnacle"]);
    if (!SPATIAL_CUES.has(cue)) return undefined;

    // Find the nearest alive contact as the spatial source
    const { x: px, y: py, heading } = state.player;
    let bestDist = Infinity;
    let bestBearing = 0;
    for (const c of state.contacts) {
      if (!c.alive) continue;
      const dx = c.x - px, dy = c.y - py;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < bestDist) {
        bestDist = d;
        bestBearing = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
      }
    }
    if (!isFinite(bestDist)) return undefined;
    return { spatial: { bearing: bestBearing, distance: bestDist, playerHeading: heading } };
  });

  const emitCue = useEffectEvent((cue: GameState["lastCue"]) => {
    const options = computeSpatialOptions(cue);
    void playCue(cue, options);
  });

  useEffect(() => {
    // Don't tick if mission has ended or game is paused
    if (state.phase === "complete" || state.phase === "failed" || paused) return;
    const id = window.setInterval(() => tick(), TICK_MS);
    return () => window.clearInterval(id);
  }, [state.phase, paused]);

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

    // Build reverse map: key → action name
    const bindings = state.unlockRecord.settings.keyBindings;
    const reverseMap: Record<string, string> = {};
    for (const [action, boundKey] of Object.entries(bindings)) {
      reverseMap[boundKey.toLowerCase()] = action;
    }

    const action = reverseMap[key];

    if (key === "?" || (event.shiftKey && key === "/") || action === "help") {
      setShowHelp((v) => !v);
      return;
    }

    if (key === "escape" || action === "pause") {
      if (showHelp) {
        setShowHelp(false);
      } else if (showSettings) {
        setShowSettings(false);
      } else {
        setPaused((v) => !v);
      }
      return;
    }

    if (key === "`" || action === "map") {
      setShowMap((v) => !v);
      return;
    }

    if (key === "~") {
      setShowDebug((v) => !v);
      return;
    }

    // Arrow keys are hardcoded fallbacks (not rebindable)
    if (key === "arrowleft") { handleAction({ type: "TURN", delta: -12 }); return; }
    if (key === "arrowright") { handleAction({ type: "TURN", delta: 12 }); return; }
    if (key === "[") { handleAction({ type: "STEP_DEPTH", delta: -1 }); return; }
    if (key === "]") { handleAction({ type: "STEP_DEPTH", delta: 1 }); return; }

    // Map bound action to game action
    switch (action) {
      case "turnLeft":
        handleAction({ type: "TURN", delta: -12 });
        break;
      case "turnRight":
        handleAction({ type: "TURN", delta: 12 });
        break;
      case "silent":
        handleAction({ type: "SET_SPEED", speed: "silent" });
        break;
      case "standard":
        handleAction({ type: "SET_SPEED", speed: "standard" });
        break;
      case "flank":
        handleAction({ type: "SET_SPEED", speed: "flank" });
        break;
      case "ping":
        event.preventDefault();
        handleAction({ type: "PING" });
        break;
      case "lock":
        handleAction({ type: "LOCK_TARGET" });
        break;
      case "fire":
        handleAction({ type: "FIRE" });
        break;
      case "quiet":
        handleAction({ type: "QUIET" });
        break;
      case "decoy":
        handleAction({ type: "DEPLOY_DECOY" });
        break;
      case "bottomSit":
        handleAction({ type: "BOTTOM_SIT" });
        break;
      case "emergencyBlow":
        handleAction({ type: "EMERGENCY_BLOW" });
        break;
      case "knuckle":
        handleAction({ type: "KNUCKLE_TURN" });
        break;
      case "passiveSonar":
        handleAction({ type: "TOGGLE_PASSIVE_SONAR" });
        break;
      default:
        // Handle non-rebindable keys
        if (key === "n") {
          handleAction({ type: "FIRE_NOISEMAKER" });
        } else if (key === "r") {
          if (isCampaign) {
            if (state.phase === "complete" || state.phase === "failed") {
              onCampaignAction({ type: "RETURN_TO_TITLE" });
            }
          } else {
            handleAction({ type: "RESTART" });
          }
        }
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
    const tutorialFeedback = getLiveCommandFeedback(state, value);
    const shouldPreserveInput = !!tutorialFeedback && !tutorialFeedback.valid;

    // Command refusal at high corruption
    if (!softenCorruption && shouldRefuseCommand(corruption, Math.random)) {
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
    if (!shouldPreserveInput) {
      setInput("");
    }
  };

  const targetDetails = (() => {
    const t = state.targetId ? state.contacts.find((c) => c.id === state.targetId) : null;
    if (!t) return "No target — ping to reveal contacts, then lock.";
    const snap = getContactSnapshot(state, t);
    const weakest = state.lockSolution.weakestAxis ? ` | WEAK ${state.lockSolution.weakestAxis.toUpperCase()}` : "";
    const hunt = state.hunt.stage !== "cold" ? ` | HUNT ${state.hunt.stage.toUpperCase()}` : "";
    return `${t.type.toUpperCase()} ${t.label} | RNG ${snap.distance.toFixed(1)} | REL ${Math.round(snap.relativeBearing)}${weakest}${hunt}`;
  })();

  const tutorialWhy = state.tutorialProgress?.mode === "guided" ? getCurrentTacticalWhy(state) : [];
  const activeTutorialStep = state.tutorialProgress?.mode === "guided" ? getCurrentStep(state) : null;
  const showTutorialWhy = showHelp && tutorialWhy.length > 0 && !!activeTutorialStep;

  return (
    <main
      className={styles.pageShell}
      style={{ "--text-scale": state.unlockRecord.settings.textScale } as React.CSSProperties}
      data-high-contrast={state.unlockRecord.settings.highContrast || undefined}
      data-reduce-motion={state.unlockRecord.settings.reduceMotion || undefined}
    >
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
        data-high-tension={envIntensity.highTension ? "true" : "false"}
        data-bottom-sitting={state.player.bottomSitting ? "true" : "false"}
        data-passive-sonar={state.player.passiveSonar ? "true" : "false"}
        data-barnacle={state.player.barnacleCount > 0 ? "true" : "false"}
        data-in-vent={state.sessionFlags.inVent ? "true" : "false"}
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
            <div
              style={{
                width: 6, height: 6, borderRadius: "50%",
                background: state.player.hull < 20 ? "rgba(255, 60, 40, 0.9)"
                  : combatAttr(state) !== "none" ? "rgba(255, 200, 80, 0.8)"
                  : "rgba(80, 255, 120, 0.4)",
                boxShadow: state.player.hull < 20 ? "0 0 6px rgba(255, 60, 40, 0.6)"
                  : combatAttr(state) !== "none" ? "0 0 4px rgba(255, 200, 80, 0.5)"
                  : "0 0 3px rgba(80, 255, 120, 0.3)",
                transition: "background 300ms, box-shadow 300ms",
                flexShrink: 0,
              }}
            />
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
            onOpenSettings={() => setShowSettings(true)}
            zoneName={isCampaign && campaignState.run?.currentZoneId
              ? getZoneTemplate(campaignState.run.currentZoneId).name
              : undefined}
            tutorial={state.tutorialProgress ? (() => {
              const step = getCurrentStep(state);
              const ghost = getGhostText(state);
              return {
                instruction: step?.instruction ?? "",
                detail: step?.detail ?? [],
                highlightKeys: step?.highlightKeys,
                highlightGauge: step?.highlightGauge,
                tacticalWhy: getCurrentTacticalWhy(state),
                totalSteps: GUIDED_STEPS.length,
                isStepComplete: state.tutorialProgress!.stepCompletedTick !== null,
                ghostText: ghost ?? undefined,
                blockedAction: state.tutorialProgress!.blockedAction ?? null,
                blockedAtTick: state.tutorialProgress!.blockedAtTick ?? 0,
                celebratingSection: state.tutorialProgress!.celebratingSection ?? null,
                waypointTarget: step?.waypointTarget,
                radarPrompt: (step as any)?.radarPrompt ?? null,
              };
            })() : undefined}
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

      {/* Pause overlay */}
      {paused && state.phase !== "complete" && state.phase !== "failed" && (
        <div className={styles.pauseOverlay}>
          <div className={styles.pauseText}>PAUSED</div>
          <div className={styles.pauseHint}>Press Escape to resume</div>
        </div>
      )}

      {/* Help overlay — toggle with ? */}
      {showHelp && (
        <div className={styles.helpOverlay} onClick={() => setShowHelp(false)}>
          <div className={styles.helpPanel} onClick={(e) => e.stopPropagation()}>
            <div className={styles.helpHeader}>
              <span>{showTutorialWhy ? "Why It Matters" : "Controls Reference"}</span>
              <button type="button" className={styles.helpClose} onClick={() => setShowHelp(false)}>ESC</button>
            </div>
            {showTutorialWhy ? (
              <div className={styles.tutorialWhyPanel}>
                <div className={styles.tutorialWhyLead}>
                  {activeTutorialStep?.instruction}
                </div>
                <div className={styles.tutorialWhyList}>
                  {tutorialWhy.map((line, i) => (
                    <p key={i}>{line}</p>
                  ))}
                </div>
                <div className={styles.helpFooter}>
                  Guided training is active, so ? is showing step context instead of the full control grid.
                </div>
              </div>
            ) : (
              <>
            <div className={styles.helpColumns}>
              <div className={styles.helpSection}>
                <div className={styles.helpSectionTitle}>Navigation</div>
                <div className={styles.helpRow}><span className={styles.helpKey}>A / D</span><span>Turn left / right</span></div>
                <div className={styles.helpRow}><span className={styles.helpKey}>1 / 2 / 3</span><span>Silent / Standard / Flank</span></div>
                <div className={styles.helpRow}><span className={styles.helpKey}>[ / ]</span><span>Depth up / down</span></div>
              </div>
              <div className={styles.helpSection}>
                <div className={styles.helpSectionTitle}>Combat</div>
                <div className={styles.helpRow}><span className={styles.helpKey}>Space</span><span>Sonar ping</span></div>
                <div className={styles.helpRow}><span className={styles.helpKey}>L</span><span>Lock target</span></div>
                <div className={styles.helpRow}><span className={styles.helpKey}>F</span><span>Fire torpedo</span></div>
                <div className={styles.helpRow}><span className={styles.helpKey}>P</span><span>Passive sonar</span></div>
              </div>
              <div className={styles.helpSection}>
                <div className={styles.helpSectionTitle}>Defence</div>
                <div className={styles.helpRow}><span className={styles.helpKey}>Q</span><span>Quiet running</span></div>
                <div className={styles.helpRow}><span className={styles.helpKey}>G</span><span>Deploy decoy</span></div>
                <div className={styles.helpRow}><span className={styles.helpKey}>N</span><span>Fire noisemaker</span></div>
                <div className={styles.helpRow}><span className={styles.helpKey}>K</span><span>Knuckle turn</span></div>
              </div>
              <div className={styles.helpSection}>
                <div className={styles.helpSectionTitle}>Special</div>
                <div className={styles.helpRow}><span className={styles.helpKey}>B</span><span>Bottom sit</span></div>
                <div className={styles.helpRow}><span className={styles.helpKey}>E</span><span>Emergency blow</span></div>
                <div className={styles.helpRow}><span className={styles.helpKey}>Tab</span><span>Autocomplete</span></div>
                <div className={styles.helpRow}><span className={styles.helpKey}>?</span><span>Toggle this help</span></div>
              </div>
            </div>
            <div className={styles.helpFooter}>
              Type commands in the terminal: <strong>ping</strong>, <strong>lock</strong>, <strong>fire</strong>, <strong>quiet</strong>, <strong>status</strong>, <strong>crew</strong>, <strong>help</strong>, <strong>topics</strong>
            </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Settings overlay */}
      {showSettings && (
        <SettingsPanel
          settings={state.unlockRecord.settings}
          onUpdate={(partial) => dispatchGameAction({ type: "SET_SETTINGS", settings: partial })}
          onClose={() => setShowSettings(false)}
        />
      )}
    </main>
  );
}


