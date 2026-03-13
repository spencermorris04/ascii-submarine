"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import styles from "./CampaignShell.module.css";
import { SubmarineGame } from "./SubmarineGame";
import {
  campaignReducer,
  createInitialCampaignState,
} from "@/lib/game/campaign/campaign-reducer";
import { UPGRADES } from "@/lib/game/campaign/loadout";
import {
  getAvailableNextZones,
  getZoneTemplate,
  ZONE_TEMPLATES,
} from "@/lib/game/campaign/zones";
import {
  clearCampaignRun,
  loadCampaignRun,
  loadUnlockRecord,
  saveCampaignRun,
  saveUnlockRecord,
} from "@/lib/game/storage";
import { getUnlockedEntries } from "@/lib/game/campaign/codex";
import type { CampaignAction, CampaignState, CrewMember, RunState, StationId, UpgradeId } from "@/lib/game/types";
import { deriveCondition, recruitCost, TRAIT_DESCRIPTIONS } from "@/lib/game/crew";

// ─── Boot Sequence Lines ──────────────────────────────────────────────────────

const BOOT_LINES = [
  { text: "ORPHEUS SYSTEMS v3.7.1", delay: 0 },
  { text: "─────────────────────────────────", delay: 80 },
  { text: "BIOS . . . . . . . . . . . . OK", delay: 200 },
  { text: "MEMORY TEST  . . . . . . . . OK  [512K]", delay: 350 },
  { text: "SONAR ARRAY  . . . . . . . . ONLINE", delay: 550 },
  { text: "RADAR ARRAY  . . . . . . . . ONLINE", delay: 700 },
  { text: "WATERFALL PROC . . . . . . . ONLINE", delay: 850 },
  { text: "TORPEDO SYS  . . . . . . . . ARMED", delay: 1000 },
  { text: "DEPTH CONTROL  . . . . . . . CALIBRATED", delay: 1120 },
  { text: "NAV COMPUTER . . . . . . . . SYNCED", delay: 1240 },
  { text: "COMMS ARRAY  . . . . . . . . ENCRYPTED", delay: 1360 },
  { text: "HULL INTEGRITY . . . . . . . 100%", delay: 1460 },
  { text: "BATTERY CELLS  . . . . . . . 100%", delay: 1560 },
  { text: "─────────────────────────────────", delay: 1700 },
  { text: "ALL SYSTEMS NOMINAL", delay: 1850 },
  { text: "AWAITING CAPTAIN INPUT . . .", delay: 2050 },
];

// ─── Page Load De-rez Overlay ─────────────────────────────────────────────────

function DerezOverlay({ onComplete }: { onComplete: () => void }) {
  const [phase, setPhase] = useState<"scanlines" | "reveal" | "done">("scanlines");

  useEffect(() => {
    const t1 = setTimeout(() => setPhase("reveal"), 600);
    const t2 = setTimeout(() => {
      setPhase("done");
      onComplete();
    }, 1800);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [onComplete]);

  if (phase === "done") return null;

  return (
    <div className={`${styles.derezOverlay} ${phase === "reveal" ? styles.derezReveal : ""}`}>
      <div className={styles.derezScanlines} />
      <div className={styles.derezContent}>
        <div className={styles.derezLogo}>
          <div className={styles.derezLogoGlyph}>⬡</div>
          <div className={styles.derezLogoText}>ORPHEUS</div>
          <div className={styles.derezLogoSub}>NAVAL SYSTEMS</div>
        </div>
        <div className={styles.derezBar}>
          <div className={styles.derezBarFill} />
        </div>
        <div className={styles.derezStatus}>INITIALIZING</div>
      </div>
      <div className={styles.derezNoise} />
    </div>
  );
}

// ─── Boot Sequence Overlay ────────────────────────────────────────────────────

function BootSequence({ onComplete }: { onComplete: () => void }) {
  const [visibleLines, setVisibleLines] = useState(0);
  const [phase, setPhase] = useState<"typing" | "fadeout" | "done">("typing");

  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    BOOT_LINES.forEach((line, i) => {
      timers.push(setTimeout(() => setVisibleLines(i + 1), line.delay));
    });
    // After last line, brief pause then fade out
    const lastDelay = BOOT_LINES[BOOT_LINES.length - 1].delay;
    timers.push(setTimeout(() => setPhase("fadeout"), lastDelay + 400));
    timers.push(setTimeout(() => {
      setPhase("done");
      onComplete();
    }, lastDelay + 1000));
    return () => timers.forEach(clearTimeout);
  }, [onComplete]);

  if (phase === "done") return null;

  return (
    <div className={`${styles.bootOverlay} ${phase === "fadeout" ? styles.bootFadeout : ""}`}>
      <div className={styles.bootScanlines} />
      <div className={styles.bootTerminal}>
        {BOOT_LINES.slice(0, visibleLines).map((line, i) => (
          <div
            key={i}
            className={`${styles.bootLine} ${i === visibleLines - 1 ? styles.bootLineNew : ""}`}
          >
            {line.text}
          </div>
        ))}
        <span className={styles.bootCursor}>█</span>
      </div>
    </div>
  );
}

// ─── Title Screen ────────────────────────────────────────────────────────────

function TitleScreen({
  onAction,
  onResume,
  lore,
  endings,
}: {
  onAction: (a: CampaignAction) => void;
  onResume: (() => void) | null;
  lore: string[];
  endings: string[];
}) {
  const [showCodex, setShowCodex] = useState(false);
  const codexEntries = getUnlockedEntries(lore);

  if (showCodex) {
    return (
      <div className={styles.panel}>
        <div className={styles.panelHeader}>
          <span>Codex — {codexEntries.length} entries</span>
          <span className={styles.panelHeaderRight}>
            {endings.length > 0 ? `${endings.length} ending(s) seen` : ""}
          </span>
        </div>
        <div className={styles.panelBody}>
          {codexEntries.length === 0 ? (
            <div className={styles.briefing}>
              <p>No lore discovered yet. Play missions and explore the terminal to uncover fragments.</p>
            </div>
          ) : (
            codexEntries.map((entry) => (
              <div key={entry.id} className={styles.codexEntry}>
                <div className={styles.codexTitle}>
                  [{entry.category.toUpperCase()}] {entry.title}
                </div>
                <div className={styles.codexText}>{entry.text}</div>
              </div>
            ))
          )}
        </div>
        <div className={styles.panelFooter}>
          <div />
          <button className={styles.btn} type="button" onClick={() => setShowCodex(false)}>
            Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.panel}>
      <div className={styles.panelBody}>
        <div className={styles.titleBlock}>
          <div className={styles.titleKicker}>North Atlantic / Operation</div>
          <h1 className={styles.titleH1}>Silent Lattice</h1>
          <div className={styles.titleSub}>Tactical submarine roguelike</div>
          <div className={styles.titleActions}>
            <button
              className={styles.btnPrimary}
              type="button"
              onClick={() => onAction({ type: "START_RUN" })}
            >
              New Run
            </button>
            {onResume && (
              <button
                className={styles.btn}
                type="button"
                onClick={onResume}
              >
                Resume Run
              </button>
            )}
            {codexEntries.length > 0 && (
              <button
                className={styles.btn}
                type="button"
                onClick={() => setShowCodex(true)}
              >
                Codex ({codexEntries.length})
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Campaign Map ────────────────────────────────────────────────────────────

function CampaignMap({
  state,
  onAction,
}: {
  state: CampaignState;
  onAction: (a: CampaignAction) => void;
}) {
  const run = state.run!;
  const completedSet = new Set(run.completedZones);

  // Determine which zones are available to choose from
  const lastCompleted = run.completedZones[run.completedZones.length - 1];
  const availableIds = lastCompleted
    ? getAvailableNextZones(run.zoneGraph, lastCompleted)
    : [run.zoneGraph.start];

  // Group zones by tier for display
  const allZoneIds = Object.keys(ZONE_TEMPLATES);
  const tiers = [0, 1, 2, 3, 4, 5];

  const selectedZone = run.currentZoneId
    ? getZoneTemplate(run.currentZoneId)
    : null;

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <span>Campaign Map</span>
        <span className={styles.panelHeaderRight}>
          Zone {run.zoneDepth + 1} / 8
        </span>
      </div>

      <div className={styles.panelBody}>
        <div className={styles.statsRow}>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Salvage</span>
            <span className={styles.statValue}>{run.salvage}</span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Corruption</span>
            <span className={`${styles.statValue} ${run.corruption > 50 ? styles.statDanger : ""}`}>
              {Math.round(run.corruption)}%
            </span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Zones Clear</span>
            <span className={styles.statValue}>{run.completedZones.length}</span>
          </div>
        </div>

        <div className={styles.corruptionBar}>
          <div className={styles.corruptionFill} style={{ width: `${run.corruption}%` }} />
        </div>

        <div className={styles.zoneList}>
          {tiers.map((tier) => {
            const zonesInTier = allZoneIds
              .map((id) => ZONE_TEMPLATES[id])
              .filter((z) => z.tier === tier);
            if (zonesInTier.length === 0) return null;

            const tierLabels = ["0 — Training", "I — Patrol", "II — Engagement", "III — Descent", "IV — The Deep", "V — Terminus"];

            return (
              <div key={tier}>
                <div className={styles.tierSeparator}>Tier {tierLabels[tier]}</div>
                {zonesInTier.map((zone) => {
                  const isCompleted = completedSet.has(zone.id);
                  const isAvailable = availableIds.includes(zone.id);
                  const isSelected = run.currentZoneId === zone.id;
                  const isLocked = !isCompleted && !isAvailable;

                  let cardClass = styles.zoneCard;
                  if (isCompleted) cardClass = styles.zoneCardCompleted;
                  else if (isSelected) cardClass = styles.zoneCardSelected;
                  else if (isLocked) cardClass = styles.zoneCardLocked;

                  const isTutorialZone = zone.id.includes("tutorial");

                  return (
                    <div
                      key={zone.id}
                      className={cardClass}
                      onClick={isAvailable && !isCompleted ? () => onAction({ type: "CHOOSE_ZONE", zoneId: zone.id }) : undefined}
                      style={isTutorialZone && !isCompleted ? { borderColor: "rgba(255, 153, 0, 0.35)" } : undefined}
                    >
                      <div className={styles.zoneTier}>
                        {isCompleted ? "CLEAR" : isAvailable ? "OPEN" : "???"}
                      </div>
                      <div>
                        <div className={styles.zoneName}>
                          {isLocked ? "???" : zone.name}
                          {isTutorialZone && !isLocked && (
                            <span style={{
                              marginLeft: "0.5rem",
                              fontSize: "0.52rem",
                              letterSpacing: "0.14em",
                              color: "#ff9900",
                              verticalAlign: "middle",
                            }}>
                              TRAINING
                            </span>
                          )}
                        </div>
                        {!isLocked && (
                          <div className={styles.zoneDesc}>
                            {isTutorialZone
                              ? (!isCompleted ? "Required" : "Training complete")
                              : (
                                <>
                                  {zone.corruptionGain > 0 ? `+${zone.corruptionGain} corruption` : "Standard ops"}
                                  {" · "}
                                  {zone.monsterPresence !== "none" ? "Hostile fauna" : "Clear waters"}
                                </>
                              )
                            }
                          </div>
                        )}
                      </div>
                      <div className={styles.zoneStatus}>
                        {isCompleted ? "Done" : isSelected ? "Selected" : isAvailable ? "Choose" : ""}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {selectedZone && (
          <div className={styles.briefing}>
            {selectedZone.briefing.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        )}
      </div>

      <div className={styles.panelFooter}>
        <button
          className={styles.btn}
          type="button"
          onClick={() => onAction({ type: "RESTART_RUN" })}
        >
          Abandon
        </button>
        <button
          className={run.currentZoneId ? styles.btnPrimary : styles.btnDisabled}
          type="button"
          onClick={run.currentZoneId ? () => onAction({ type: "START_ZONE" }) : undefined}
        >
          Deploy
        </button>
      </div>
    </div>
  );
}

// ─── Loadout Screen ──────────────────────────────────────────────────────────

// ─── Crew Roster Panel (used in Loadout screen) ─────────────────────────────

const STATION_OPTIONS: (StationId | null)[] = ["sonar", "torpedo", "helm", "reactor", "sickbay", null];

function CrewRosterPanel({
  crew,
  recruitPool,
  salvage,
  onAction,
}: {
  crew: CrewMember[];
  recruitPool: CrewMember[];
  salvage: number;
  onAction: (a: CampaignAction) => void;
}) {
  const aliveCrew = crew.filter((m) => m.alive);

  return (
    <div className={styles.crewSection}>
      <div className={styles.crewHeader}>Crew Roster ({aliveCrew.length}/{crew.length})</div>

      <div className={styles.crewGrid}>
        {crew.map((member) => {
          const condition = deriveCondition(member);
          const isDead = !member.alive;

          return (
            <div
              key={member.id}
              className={isDead ? styles.crewCardDead : condition === "healthy" ? styles.crewCard : styles.crewCardWarn}
            >
              <div className={styles.crewName}>
                {member.name}
                {isDead && " [KIA]"}
              </div>
              <div className={styles.crewInfo}>
                {member.role} • {member.trait}
                <span className={styles.crewTraitHint} title={TRAIT_DESCRIPTIONS[member.trait]}>?</span>
              </div>
              <div className={styles.crewStats}>
                sk:{member.skill} fat:{Math.round(member.fatigue)} mor:{Math.round(member.morale)}
                {member.injury > 0 && ` inj:${Math.round(member.injury)}`}
              </div>
              {!isDead && (
                <div className={styles.crewStation}>
                  <select
                    value={member.station ?? "rest"}
                    onChange={(e) => {
                      const val = e.target.value;
                      const station = val === "rest" ? null : (val as StationId);
                      onAction({ type: "ASSIGN_CREW", crewId: member.id, station });
                    }}
                  >
                    <option value="rest">Rest</option>
                    {STATION_OPTIONS.filter((s) => s !== null).map((s) => (
                      <option key={s} value={s}>{s!.toUpperCase()}</option>
                    ))}
                  </select>
                  <button
                    className={styles.btnSmall}
                    type="button"
                    onClick={() => onAction({ type: "DISMISS_CREW", crewId: member.id })}
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Recruitment */}
      {recruitPool.length > 0 && (
        <div className={styles.recruitSection}>
          <div className={styles.crewHeader}>Available Recruits</div>
          <div className={styles.crewGrid}>
            {recruitPool.map((recruit) => {
              const cost = recruitCost(recruit);
              const canAfford = salvage >= cost;
              const atCap = aliveCrew.length >= 8;

              return (
                <div key={recruit.id} className={canAfford && !atCap ? styles.crewCard : styles.crewCardDisabled}>
                  <div className={styles.crewName}>{recruit.name}</div>
                  <div className={styles.crewInfo}>
                    {recruit.role} • {recruit.trait}
                  </div>
                  <div className={styles.crewStats}>sk:{recruit.skill}</div>
                  <button
                    className={styles.btnSmall}
                    type="button"
                    disabled={!canAfford || atCap}
                    onClick={() => onAction({ type: "RECRUIT_CREW", crewId: recruit.id })}
                  >
                    Recruit ({cost} salvage)
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function LoadoutScreen({
  state,
  onAction,
}: {
  state: CampaignState;
  onAction: (a: CampaignAction) => void;
}) {
  const run = state.run!;
  const zone = run.currentZoneId ? getZoneTemplate(run.currentZoneId) : null;

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <span>Loadout — {zone?.name ?? "Next Zone"}</span>
        <span className={styles.panelHeaderRight}>
          Salvage: {run.salvage}
        </span>
      </div>

      <div className={styles.panelBody}>
        {zone && (
          <div className={styles.briefing}>
            {zone.briefing.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        )}

        <div className={styles.upgradeGrid}>
          {UPGRADES.map((upgrade) => {
            const canBuy = upgrade.canBuy(run.loadout) && run.salvage >= upgrade.cost;
            const owned = !upgrade.canBuy(run.loadout);

            let cardClass = styles.upgradeCard;
            if (owned) cardClass = styles.upgradeCardOwned;
            else if (!canBuy) cardClass = styles.upgradeCardDisabled;

            return (
              <div
                key={upgrade.id}
                className={cardClass}
                onClick={canBuy ? () => onAction({ type: "BUY_UPGRADE", upgrade: upgrade.id as UpgradeId }) : undefined}
              >
                <div className={styles.upgradeName}>
                  {upgrade.label}
                  {owned && " ✓"}
                </div>
                <div className={styles.upgradeDesc}>{upgrade.description}</div>
                {!owned && (
                  <div className={styles.upgradeCost}>{upgrade.cost} salvage</div>
                )}
              </div>
            );
          })}
        </div>

        <div className={styles.statsRow}>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Torpedoes</span>
            <span className={styles.statValue}>{run.loadout.torpedoCapacity}</span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Sonar</span>
            <span className={styles.statValue}>Tier {run.loadout.sonarRange}</span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Hull</span>
            <span className={styles.statValue}>+{run.loadout.hullPlating}</span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Battery</span>
            <span className={styles.statValue}>+{run.loadout.batteryCapacity}</span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Stealth</span>
            <span className={styles.statValue}>{run.loadout.stealthCoating ? "Yes" : "No"}</span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Decoys</span>
            <span className={styles.statValue}>{run.loadout.decoyCount}</span>
          </div>
        </div>

        {/* ── Crew Roster ── */}
        <CrewRosterPanel crew={run.crew} recruitPool={run.recruitPool} salvage={run.salvage} onAction={onAction} />
      </div>

      <div className={styles.panelFooter}>
        <button
          className={styles.btn}
          type="button"
          onClick={() => onAction({ type: "RESTART_RUN" })}
        >
          Abandon Run
        </button>
        <button
          className={styles.btnPrimary}
          type="button"
          onClick={() => onAction({ type: "START_ZONE" })}
        >
          Deploy
        </button>
      </div>
    </div>
  );
}

// ─── Debrief Screen ──────────────────────────────────────────────────────────

function DebriefScreen({
  state,
  onAction,
}: {
  state: CampaignState;
  onAction: (a: CampaignAction) => void;
}) {
  const debrief = state.lastDebrief!;
  const isTutorialDebrief = debrief.zoneName.toLowerCase().includes("tutorial")
    || debrief.zoneName.toLowerCase().includes("training");

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <span>{isTutorialDebrief ? "Training Debrief" : "Mission Debrief"} — {debrief.zoneName}</span>
        <span className={styles.panelHeaderRight}>
          {isTutorialDebrief ? "Training Complete" : "Zone Complete"}
        </span>
      </div>

      <div className={styles.panelBody}>
        {isTutorialDebrief && (
          <div className={styles.briefing}>
            <p style={{ color: "#ff9900", letterSpacing: "0.14em", textTransform: "uppercase", fontSize: "0.72rem", marginBottom: "0.5rem" }}>
              TRAINING COMPLETE — Ready for deployment
            </p>
            <p>Skills demonstrated: sonar operation, navigation, target engagement, evasive maneuvers.</p>
            <p>You are cleared for active combat operations. Good hunting, Captain.</p>
          </div>
        )}

        {!isTutorialDebrief && (
          <div className={styles.debriefGrid}>
            <div className={styles.debriefItem}>
              <span>Submarines</span>
              <strong>{debrief.killsSubs} destroyed</strong>
            </div>
            <div className={styles.debriefItem}>
              <span>Boats</span>
              <strong>{debrief.killsBoats} destroyed</strong>
            </div>
            <div className={styles.debriefItem}>
              <span>Hull</span>
              <strong>{debrief.hullRemaining}% remaining</strong>
            </div>
            <div className={styles.debriefItem}>
              <span>Network Alert</span>
              <strong>{debrief.networkAlert}</strong>
            </div>
            <div className={styles.debriefItem}>
              <span>Time</span>
              <strong>{debrief.ticksElapsed} ticks</strong>
            </div>
            <div className={styles.debriefItem}>
              <span>Corruption</span>
              <strong>+{debrief.corruptionGained}</strong>
            </div>
          </div>
        )}

        {isTutorialDebrief && (
          <div className={styles.debriefGrid}>
            <div className={styles.debriefItem}>
              <span>Hull</span>
              <strong>{debrief.hullRemaining}% remaining</strong>
            </div>
            <div className={styles.debriefItem}>
              <span>Time</span>
              <strong>{debrief.ticksElapsed} ticks</strong>
            </div>
          </div>
        )}

        {!isTutorialDebrief && (
          <div className={styles.salvageTotal}>
            <span>Salvage Earned</span>
            +{debrief.salvageEarned}
          </div>
        )}

        {/* Crew casualties */}
        {(debrief.crewLost.length > 0 || debrief.crewInjured.length > 0) && (
          <div className={styles.crewDebrief}>
            {debrief.crewLost.length > 0 && (
              <div className={styles.crewLost}>
                KIA: {debrief.crewLost.join(", ")}
              </div>
            )}
            {debrief.crewInjured.length > 0 && (
              <div className={styles.crewInjuredLabel}>
                Injured: {debrief.crewInjured.join(", ")}
              </div>
            )}
          </div>
        )}
      </div>

      <div className={styles.panelFooter}>
        <div />
        <button
          className={styles.btnPrimary}
          type="button"
          onClick={() => onAction({ type: "CONTINUE_TO_NEXT_ZONE" })}
        >
          Continue
        </button>
      </div>
    </div>
  );
}

// ─── Game Over Screen ────────────────────────────────────────────────────────

function GameOverScreen({
  state,
  onAction,
}: {
  state: CampaignState;
  onAction: (a: CampaignAction) => void;
}) {
  const debrief = state.lastDebrief;
  const run = state.run;

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <span>Signal Lost</span>
        <span className={styles.panelHeaderRight}>Run Ended</span>
      </div>

      <div className={styles.panelBody}>
        <div className={styles.endingBlock}>
          <div className={styles.endingTitleFail}>Mission Failed</div>
          <div className={styles.endingDesc}>
            {debrief?.ending === "destroyed" && "Critical hull breach. The ocean reclaimed its territory."}
            {debrief?.ending === "consumed" && "Contact with vessel lost inside unidentified mass. No wreckage recovered."}
            {debrief?.ending === "depleted" && "Battery collapse. The vessel drifts in silence now."}
            {!debrief?.ending && "The sea keeps its secrets."}
          </div>
        </div>

        {run && (
          <div className={styles.statsRow}>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Zones Completed</span>
              <span className={styles.statValue}>{run.completedZones.length} / 8</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Total Salvage</span>
              <span className={styles.statValue}>{run.salvage}</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Corruption</span>
              <span className={styles.statValue}>{Math.round(run.corruption)}%</span>
            </div>
          </div>
        )}
      </div>

      <div className={styles.panelFooter}>
        <div />
        <button
          className={styles.btnPrimary}
          type="button"
          onClick={() => onAction({ type: "RESTART_RUN" })}
        >
          New Run
        </button>
      </div>
    </div>
  );
}

// ─── Victory Screen ──────────────────────────────────────────────────────────

function VictoryScreen({
  state,
  onAction,
}: {
  state: CampaignState;
  onAction: (a: CampaignAction) => void;
}) {
  const run = state.run;
  const corruption = run?.corruption ?? 0;
  const loreCount = state.unlockRecord.lore.length;

  // Ending text varies based on final corruption level
  const endingText = corruption >= 80
    ? "The Choir is silent. But your hull sings their frequency now. The corruption has rewritten something fundamental. You surface, but the crew speaks in harmonics."
    : corruption >= 50
    ? "The Choir is silent. The corruption fades slowly, like a dream you can't quite shake. You'll hear them in the deep water for years. But you survived."
    : "The Choir is silent. Clean extraction. The ocean is just an ocean again. For now.";

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <span>Extraction Complete</span>
        <span className={styles.panelHeaderRight}>Operation Silent Lattice</span>
      </div>

      <div className={styles.panelBody}>
        <div className={styles.endingBlock}>
          <div className={styles.endingTitleWin}>Mission Complete</div>
          <div className={styles.endingDesc}>
            {endingText}
          </div>
        </div>

        {run && (
          <div className={styles.statsRow}>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Zones Completed</span>
              <span className={styles.statValue}>{run.completedZones.length}</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Final Salvage</span>
              <span className={styles.statValue}>{run.salvage}</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Corruption</span>
              <span className={styles.statValue}>{Math.round(corruption)}%</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Lore Found</span>
              <span className={styles.statValue}>{loreCount}</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Endings Seen</span>
              <span className={styles.statValue}>{state.unlockRecord.endings.length}</span>
            </div>
          </div>
        )}
      </div>

      <div className={styles.panelFooter}>
        <div />
        <button
          className={styles.btnPrimary}
          type="button"
          onClick={() => onAction({ type: "RESTART_RUN" })}
        >
          New Run
        </button>
      </div>
    </div>
  );
}

// ─── Main Shell ──────────────────────────────────────────────────────────────

export function CampaignShell() {
  const [state, dispatch] = useReducer(campaignReducer, undefined, createInitialCampaignState);
  const hasLoadedRef = useRef(false);
  const [savedRun, setSavedRun] = useState<RunState | null>(() => loadCampaignRun());
  const [showDerez, setShowDerez] = useState(true);
  const [showBoot, setShowBoot] = useState(false);
  const [bootTarget, setBootTarget] = useState<CampaignAction | null>(null);
  const prevScreenRef = useRef(state.screen);

  const handleDerezComplete = useCallback(() => setShowDerez(false), []);
  const handleBootComplete = useCallback(() => {
    setShowBoot(false);
    if (bootTarget) {
      dispatch(bootTarget);
      setBootTarget(null);
    }
  }, [bootTarget]);

  // Load unlocks and saved run on mount
  useEffect(() => {
    dispatch({ type: "LOAD_CAMPAIGN_UNLOCKS", unlocks: loadUnlockRecord() });
    hasLoadedRef.current = true;
  }, []);

  const handleResume = useCallback(() => {
    if (!savedRun) return;
    dispatch({ type: "RESUME_RUN", run: savedRun });
    setSavedRun(null);
  }, [savedRun]);

  // Save unlocks when they change
  useEffect(() => {
    if (!hasLoadedRef.current) return;
    saveUnlockRecord(state.unlockRecord);
  }, [state.unlockRecord]);

  // Save campaign run state when it changes
  useEffect(() => {
    if (!hasLoadedRef.current) return;
    if (state.run) {
      saveCampaignRun(state.run);
    } else {
      clearCampaignRun();
    }
  }, [state.run]);

  // Track screen transitions for boot sequence trigger
  useEffect(() => {
    prevScreenRef.current = state.screen;
  }, [state.screen]);

  const handleAction = (action: CampaignAction) => {
    // Intercept START_ZONE to show boot sequence
    if (action.type === "START_ZONE") {
      setBootTarget(action);
      setShowBoot(true);
      return;
    }
    dispatch(action);
  };

  // When in mission mode, render the SubmarineGame with campaign wrapper
  if (state.screen === "mission" && state.mission) {
    return (
      <SubmarineGame
        campaignState={state}
        onCampaignAction={(a) => dispatch(a)}
      />
    );
  }

  return (
    <main className={styles.shell}>
      <div className={styles.backgroundGlow} />

      {showDerez && <DerezOverlay onComplete={handleDerezComplete} />}
      {showBoot && <BootSequence onComplete={handleBootComplete} />}

      {state.screen === "title" && (
        <TitleScreen
          onAction={handleAction}
          onResume={savedRun ? handleResume : null}
          lore={state.unlockRecord.lore}
          endings={state.unlockRecord.endings}
        />
      )}

      {state.screen === "campaign-map" && state.run && (
        <CampaignMap state={state} onAction={handleAction} />
      )}

      {state.screen === "loadout" && state.run && (
        <LoadoutScreen state={state} onAction={handleAction} />
      )}

      {state.screen === "debrief" && state.lastDebrief && (
        <DebriefScreen state={state} onAction={handleAction} />
      )}

      {state.screen === "game-over" && (
        <GameOverScreen state={state} onAction={handleAction} />
      )}

      {state.screen === "victory" && (
        <VictoryScreen state={state} onAction={handleAction} />
      )}
    </main>
  );
}
