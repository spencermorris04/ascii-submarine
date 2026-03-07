"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useReducer, useRef, useState } from "react";

import styles from "./SubmarineGame.module.css";
import { useAudioEngine } from "@/lib/game/audio";
import {
  createInitialState,
  gameReducer,
  getContactSnapshot,
  getLockStage,
  missionStatus,
  renderDebugMap,
  renderPeriscope,
  renderProximity,
  renderRadar,
  summarizeTarget,
} from "@/lib/game/engine";
import { loadUnlockRecord, saveUnlockRecord } from "@/lib/game/storage";
import type { DepthBand, GameAction, GameState } from "@/lib/game/types";

const TICK_MS = 280;
const MIN_WIDTH = 900;
const MIN_HEIGHT = 540;

type RightTab = "proximity" | "vitals" | "mission" | "keys";

// ─── State-reactive data attribute helpers ─────────────────────────────────────

function batteryAttr(battery: number): string {
  if (battery < 20) return "critical";
  if (battery < 45) return "low";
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
  if (boatsLeft > 0) return "raise periscope  —  look periscope  —  lock  —  fire";

  return "where  —  ask about extraction";
}

// ─── Sub-components ────────────────────────────────────────────────────────────

function StatusBlock({ label, value, danger = false }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className={`${styles.statusBlock} ${danger ? styles.danger : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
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
  onAction,
  targetDetails,
}: {
  state: GameState;
  onAction: (a: GameAction) => void;
  targetDetails: string;
}) {
  const isPeriscope = state.activeView === "periscope";
  const lockStage = getLockStage(state);
  const lockLabel =
    lockStage === "fire-ready" ? "FIRE READY" :
    lockStage === "locked"     ? `LOCK ${Math.round(state.lockProgress)}%` :
    lockStage === "tracked"    ? `TRACK ${Math.round(state.lockProgress)}%` :
    lockStage === "painted"    ? "PAINTED" : "";

  const preRef = useRef<HTMLPreElement>(null);
  const [dims, setDims] = useState({ cols: 60, rows: 22 });

  useLayoutEffect(() => {
    const pre = preRef.current;
    if (!pre) return;

    function measure() {
      if (!pre) return;
      // Measure actual character dimensions by appending a hidden ruler span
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
      const PAD = 24; // ~0.75rem × 2 sides
      const cols = Math.max(20, Math.floor((pr.width - PAD) / charW));
      const rows = Math.max(8, Math.floor((pr.height - PAD) / charH));
      setDims((prev) => (prev.cols === cols && prev.rows === rows ? prev : { cols, rows }));
    }

    const ro = new ResizeObserver(measure);
    ro.observe(pre);
    measure();
    return () => ro.disconnect();
  }, []);

  const content = isPeriscope
    ? renderPeriscope(state, dims.cols, dims.rows)
    : renderRadar(state, dims.cols, dims.rows);

  return (
    <div className={styles.sensorPanel}>
      <div className={styles.panelHeader}>
        <span>{isPeriscope ? "PERISCOPE" : "RADAR ARRAY"}</span>
        <span className={styles.panelHeaderRight}>
          {lockLabel ? `${lockLabel}  |  ` : ""}{summarizeTarget(state)}
        </span>
      </div>
      <pre
        ref={preRef}
        className={`${styles.sensorDisplay} ${isPeriscope ? styles.periscope : ""}`}
      >
        {content}
      </pre>
      <div className={styles.sensorFooter}>
        <span className={styles.sensorFooterTarget}>{targetDetails}</span>
        <div className={styles.toggleGroup}>
          <button
            className={!isPeriscope ? styles.activeToggle : ""}
            type="button"
            onClick={() => onAction({ type: "SET_VIEW", view: "radar" })}
          >
            Radar
          </button>
          <button
            className={isPeriscope ? styles.activeToggle : ""}
            type="button"
            onClick={() => onAction({ type: "SET_VIEW", view: "periscope" })}
          >
            Scope
          </button>
        </div>
      </div>
    </div>
  );
}

function TerminalPanel({
  state,
  input,
  setInput,
  onSubmit,
  terminalRef,
}: {
  state: GameState;
  input: string;
  setInput: (v: string) => void;
  onSubmit: (v: string) => void;
  terminalRef: React.RefObject<HTMLDivElement | null>;
}) {
  const hint = deriveInputHint(state);
  return (
    <div className={styles.terminalPanel}>
      <div className={styles.panelHeader}>
        <span>ORPHEUS TERMINAL</span>
        <span className={styles.panelHeaderRight}>{state.phase.toUpperCase()}</span>
      </div>
      <div className={styles.terminalLog} ref={terminalRef}>
        {state.transcript.map((entry) => (
          <div key={entry.id} className={`${styles.terminalLine} ${styles[entry.speaker]} ${styles[entry.tone]}`}>
            <span className={styles.terminalSpeaker}>{entry.speaker}</span>
            <span>{entry.text}</span>
          </div>
        ))}
      </div>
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
          className={styles.terminalInput}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={hint}
        />
      </form>
    </div>
  );
}

function RightPanel({
  state,
  onAction,
  activeTab,
  setActiveTab,
}: {
  state: GameState;
  onAction: (a: GameAction) => void;
  activeTab: RightTab;
  setActiveTab: (t: RightTab) => void;
}) {
  const mission = missionStatus(state);
  const tabs: { id: RightTab; label: string }[] = [
    { id: "proximity", label: "PROX" },
    { id: "vitals", label: "VITS" },
    { id: "mission", label: "OBJ" },
    { id: "keys", label: "KEYS" },
  ];

  return (
    <div className={styles.rightPanel}>
      <div className={styles.panelHeader}>
        <span>SYSTEMS</span>
        <span className={styles.panelHeaderRight}>{mission.objectiveLine}</span>
      </div>

      <div className={styles.tabs}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`${styles.tabBtn} ${activeTab === t.id ? styles.tabBtnActive : ""}`}
            onClick={() => setActiveTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className={styles.tabContent}>
        {activeTab === "proximity" && (
          <pre className={styles.proximityDisplay}>{renderProximity(state)}</pre>
        )}

        {activeTab === "vitals" && (
          <div className={styles.statusGrid}>
            <StatusBlock label="Hull" value={`${Math.round(state.player.hull)}%`} danger={state.player.hull < 35} />
            <StatusBlock
              label="Battery"
              value={`${Math.round(state.player.battery)}%`}
              danger={state.player.battery < 35}
            />
            <StatusBlock
              label="Noise"
              value={`${Math.round(state.player.noise)}`}
              danger={state.player.noise > 60}
            />
            <StatusBlock
              label="Stress"
              value={`${Math.round(state.player.stress)}`}
              danger={state.player.stress > 65}
            />
            <StatusBlock label="Speed" value={state.player.speed.toUpperCase()} />
            <StatusBlock label="Depth" value={state.player.depth.toUpperCase()} />
            <StatusBlock label="Heading" value={`${Math.round(state.player.heading)}°`} />
            <StatusBlock label="Torpedoes" value={`${state.player.torpedoes}`} danger={state.player.torpedoes === 0} />
          </div>
        )}

        {activeTab === "mission" && (
          <div className={styles.missionTab}>
            <div className={styles.missionRow}>
              <span>Objectives</span>
              {mission.objectiveLine}
            </div>
            <div className={styles.missionRow}>
              <span>Extraction</span>
              {mission.extractionLine}
            </div>
            <div className={styles.missionRow}>
              <span>Target</span>
              {summarizeTarget(state)}
            </div>
            {(state.phase === "complete" || state.phase === "failed") && (
              <div className={styles.endingBanner}>
                <strong>{state.phase === "complete" ? "MISSION ENDS" : "SIGNAL LOST"}</strong>
                <span>{state.ending?.replace(/-/g, " ")}</span>
              </div>
            )}
          </div>
        )}

        {activeTab === "keys" && (
          <div className={styles.keysTab}>
            {[
              ["A / ←", "Turn left"],
              ["D / →", "Turn right"],
              ["1", "Speed: silent"],
              ["2", "Speed: standard"],
              ["3", "Speed: flank"],
              ["[ / ]", "Depth up / down"],
              ["TAB", "Swap sensor view"],
              ["SPACE", "Sonar ping"],
              ["L", "Lock target"],
              ["F", "Fire torpedo"],
              ["Q", "Quiet running"],
              ["R", "New run"],
            ].map(([bind, desc]) => (
              <div key={bind} className={styles.keyRow}>
                <span className={styles.keyBind}>{bind}</span>
                <span className={styles.keyDesc}>{desc}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={styles.quickControls}>
        <button type="button" onClick={() => onAction({ type: "PING" })}>Ping</button>
        <button type="button" onClick={() => onAction({ type: "LOCK_TARGET" })}>Lock</button>
        <button type="button" onClick={() => onAction({ type: "FIRE" })}>Fire</button>
        <button type="button" onClick={() => onAction({ type: "QUIET" })}>Quiet</button>
      </div>
    </div>
  );
}

// ─── Main component ────────────────────────────────────────────────────────────

export function SubmarineGame() {
  const [state, dispatch] = useGameState();
  const [input, setInput] = useState("");
  const [activeTab, setActiveTab] = useState<RightTab>("proximity");
  const [showDebug, setShowDebug] = useState(false);
  const hasLoadedUnlocks = useRef(false);
  const terminalRef = useRef<HTMLDivElement | null>(null);
  const { playCue, ensureContext } = useAudioEngine(state.unlockRecord.settings.muted, state);

  useEffect(() => {
    dispatch({ type: "LOAD_UNLOCKS", unlocks: loadUnlockRecord() });
    hasLoadedUnlocks.current = true;
  }, [dispatch]);

  useEffect(() => {
    if (!hasLoadedUnlocks.current) return;
    saveUnlockRecord(state.unlockRecord);
  }, [state.unlockRecord]);

  // Auto-switch to OBJ tab when game ends so ending banner is visible
  useEffect(() => {
    if (state.phase === "complete" || state.phase === "failed") {
      setActiveTab("mission");
    }
  }, [state.phase]);

  const tick = useEffectEvent(() => dispatch({ type: "TICK" }));
  const emitCue = useEffectEvent((cue: GameState["lastCue"]) => void playCue(cue));

  useEffect(() => {
    const id = window.setInterval(() => tick(), TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    emitCue(state.lastCue);
  }, [state.lastCue, state.lastCueNonce]);

  useEffect(() => {
    const el = terminalRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.transcript.length]);

  const handleAction = (action: GameAction) => {
    void ensureContext();
    dispatch(action);
  };

  const handleKeyboard = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;

    const key = event.key.toLowerCase();

    if (key === "`") {
      setShowDebug((v) => !v);
      return;
    }

    if (key === "tab") {
      event.preventDefault();
      handleAction({ type: "SET_VIEW", view: state.activeView === "radar" ? "periscope" : "radar" });
      return;
    }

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
      case "r":
        handleAction({ type: "RESTART" });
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
    dispatch({ type: "TERMINAL_INPUT", input: value });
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
        data-stress={stressAttr(state.player.stress)}
        data-monster={monsterAttr(state)}
        data-alert={alertAttr(state.networkAlertLevel)}
      >
        {/* Compact header */}
        <header className={styles.topBar}>
          <div className={styles.topTitle}>
            <span className={styles.kicker}>North Atlantic / Silent Lattice</span>
            <h1>ASCII Submarine Hunter</h1>
          </div>
          <div className={styles.topMeta}>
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
              onClick={() => handleAction({ type: "RESTART" })}
            >
              New Run
            </button>
          </div>
        </header>

        {/* 4-column dashboard */}
        <div className={styles.mainGrid}>
          <DepthGauge depth={state.player.depth} />
          <SensorPanel state={state} onAction={handleAction} targetDetails={targetDetails} />
          <TerminalPanel
            state={state}
            input={input}
            setInput={setInput}
            onSubmit={handleTerminalSubmit}
            terminalRef={terminalRef}
          />
          <RightPanel
            state={state}
            onAction={handleAction}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
          />
        </div>
      </div>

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
