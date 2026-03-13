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
          Zone {run.zoneDepth + 1} / 9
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

                  const isTutorialZone = zone.tier === 0;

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
                              : zone.routeHint ?? (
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

        {/* Route consequences — show active modifiers before Deploy */}
        {selectedZone && run.routeConsequences && (() => {
          const rc = run.routeConsequences;
          const family = selectedZone.familyConfig?.family ?? "patrol-hunt";
          const isFinal = run.currentZoneId === run.zoneGraph.finalZone;
          const tags: { label: string; style: string }[] = [];

          if (rc.corridorBurned && family === "silent-transit") {
            tags.push({ label: "Corridor burned: +15 starting alert", style: styles.consequenceTagDanger });
          }
          if (rc.corridorBurned && family !== "silent-transit") {
            tags.push({ label: "Corridor burned: enemy patrols tighter", style: styles.consequenceTagWarn });
          }
          if (rc.ghostRunCount > 0) {
            tags.push({ label: `Ghost streak ×${rc.ghostRunCount}: crew morale +${rc.ghostRunCount * 8}`, style: styles.consequenceTagGood });
          }
          if (rc.totalKills >= 8) {
            tags.push({ label: `High kill count (${rc.totalKills}): enemies start alert +10`, style: styles.consequenceTagWarn });
          }
          if (rc.artifactRecovered && isFinal) {
            tags.push({ label: "ORPHEUS intel: corruption resistance active", style: styles.consequenceTagMystery });
          }
          if (rc.artifactRecovered && !isFinal) {
            tags.push({ label: "November-7 data recovered", style: styles.consequenceTagMystery });
          }
          if (rc.cleanZoneStreak >= 2) {
            tags.push({ label: `Clean zone streak ×${rc.cleanZoneStreak}: better recruits`, style: styles.consequenceTagGood });
          }

          if (tags.length === 0) return null;

          return (
            <div className={styles.consequenceList}>
              {tags.map((tag, i) => (
                <span key={i} className={tag.style}>{tag.label}</span>
              ))}
            </div>
          );
        })()}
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
  const isTutorialDebrief = state.run?.currentZoneId
    ? getZoneTemplate(state.run.currentZoneId).tier === 0
    : debrief.zoneName.toLowerCase().includes("tutorial")
      || debrief.zoneName.toLowerCase().includes("training");

  const familyLabel =
    debrief.family === "silent-transit" ? "Stealth Transit"
    : debrief.family === "recovery" ? "Recovery Operation"
    : "Combat Patrol";

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <span>{isTutorialDebrief ? "Training Debrief" : "Mission Debrief"} — {debrief.zoneName}</span>
        <span className={styles.panelHeaderRight}>
          {isTutorialDebrief ? "Training Complete" : familyLabel}
        </span>
      </div>

      <div className={styles.panelBody}>
        {/* Narrative lines — the authored mission story */}
        {debrief.narrativeLines.length > 0 && (
          <div className={styles.briefing}>
            {debrief.narrativeLines.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        )}

        {isTutorialDebrief && (
          <div className={styles.briefing}>
            <p style={{ color: "#ff9900", letterSpacing: "0.14em", textTransform: "uppercase", fontSize: "0.72rem", marginBottom: "0.5rem" }}>
              TRAINING COMPLETE — Ready for deployment
            </p>
            {debrief.skillsChecklist && debrief.skillsChecklist.length > 0 ? (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "0.25rem 1rem", marginBottom: "0.5rem" }}>
                {debrief.skillsChecklist.map((item) => (
                  <div key={item.skill} style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.72rem" }}>
                    <span style={{ color: item.demonstrated ? "#00ff41" : "rgba(255,80,60,0.7)", fontWeight: "bold" }}>
                      {item.demonstrated ? "\u2713" : "\u2717"}
                    </span>
                    <span style={{ color: item.demonstrated ? "rgba(180,255,220,0.85)" : "rgba(180,255,220,0.4)" }}>
                      {item.skill}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p>Skills demonstrated: sonar operation, navigation, target engagement, evasive maneuvers.</p>
            )}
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

        {/* Family bonus/penalty */}
        {debrief.familyBonusSalvage !== 0 && (
          <div className={styles.salvageTotal} style={{ opacity: 0.8 }}>
            <span>{debrief.familyBonusLabel}</span>
            {debrief.familyBonusSalvage > 0 ? "+" : ""}{debrief.familyBonusSalvage}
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

        {/* Post-mission coaching */}
        {debrief.coachingLines.length > 0 && (
          <div className={styles.coaching}>
            <div className={styles.coachingHeader}>ORPHEUS Analysis</div>
            {debrief.coachingLines.map((line, i) => (
              <p key={i} className={styles.coachingLine}>{line}</p>
            ))}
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

  // Use authored narrative lines if available, fall back to generic
  const narrativeLines = debrief?.narrativeLines ?? [];
  const hasNarrative = narrativeLines.length > 0;

  // Epitaph based on how far the run got
  const depth = run?.completedZones.length ?? 0;
  const epitaph =
    depth === 0 ? "The first patrol claimed another boat."
    : depth <= 2 ? "The run ended before the ocean showed its real face."
    : depth <= 4 ? "Deep enough to learn what hides down here. Not deep enough to survive it."
    : depth <= 6 ? "The crew made it further than most. The Lattice remembers."
    : "Almost. The signal was within reach.";

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <span>Signal Lost</span>
        <span className={styles.panelHeaderRight}>
          {debrief?.zoneName ?? "Run Ended"}
        </span>
      </div>

      <div className={styles.panelBody}>
        <div className={styles.endingBlock}>
          <div className={styles.endingTitleFail}>
            {debrief?.ending === "consumed" ? "Contact Lost"
            : debrief?.ending === "depleted" ? "Power Failure"
            : "Hull Breach"}
          </div>
        </div>

        {hasNarrative ? (
          <div className={styles.endingNarrativeFail}>
            {narrativeLines.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        ) : (
          <div className={styles.endingDesc}>
            {debrief?.ending === "destroyed" && "Critical hull breach. The ocean reclaimed its territory."}
            {debrief?.ending === "consumed" && "Contact with vessel lost inside unidentified mass. No wreckage recovered."}
            {debrief?.ending === "depleted" && "Battery collapse. The vessel drifts in silence now."}
            {!debrief?.ending && "The sea keeps its secrets."}
          </div>
        )}

        <div className={styles.endingEpitaph}>{epitaph}</div>

        {/* Post-failure coaching */}
        {debrief?.coachingLines && debrief.coachingLines.length > 0 && (
          <div className={styles.coaching}>
            <div className={styles.coachingHeader}>ORPHEUS Analysis</div>
            {debrief.coachingLines.map((line, i) => (
              <p key={i} className={styles.coachingLine}>{line}</p>
            ))}
          </div>
        )}

        {run && (
          <div className={styles.statsRow}>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Zones Completed</span>
              <span className={styles.statValue}>{run.completedZones.length} / 9</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Total Salvage</span>
              <span className={styles.statValue}>{run.salvage}</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Corruption</span>
              <span className={styles.statValue}>{Math.round(run.corruption)}%</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Crew Lost</span>
              <span className={styles.statValue}>{run.crewLostTotal}</span>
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
  const debrief = state.lastDebrief;
  const corruption = run?.corruption ?? 0;
  const loreCount = state.unlockRecord.lore.length;
  const rc = run?.routeConsequences;

  // Ending text varies based on corruption + route consequences
  const hasArtifact = rc?.artifactRecovered ?? false;
  const ghostRuns = rc?.ghostRunCount ?? 0;
  const crewLost = run?.crewLostTotal ?? 0;

  const endingTitle =
    corruption >= 80 ? "Frequency Shift"
    : corruption >= 50 ? "Scarred Extraction"
    : hasArtifact ? "Full Recovery"
    : "Clean Extraction";

  const endingLines: string[] = [];

  if (corruption >= 80) {
    endingLines.push(
      "The Choir is silent. But your hull sings their frequency now.",
      "The corruption has rewritten something fundamental. You surface, but the crew speaks in harmonics.",
      hasArtifact
        ? "ORPHEUS kept a copy of the NOVEMBER-7 data. It says the recording was always meant for it."
        : "Whatever the Lattice was transmitting, it found a receiver. You were not the intended audience.",
    );
  } else if (corruption >= 50) {
    endingLines.push(
      "The Choir is silent. The corruption fades slowly, like a dream you cannot shake.",
      crewLost > 3
        ? `${crewLost} names that will not surface with the boat. The deep keeps its own crew.`
        : "You will hear them in the deep water for years. But you survived.",
      hasArtifact
        ? "ORPHEUS sealed the NOVEMBER-7 data. The recording changes the next war — if anyone believes it."
        : "The Lattice remains. You passed through it, but it is not finished.",
    );
  } else {
    endingLines.push(
      "The Choir is silent. Clean extraction. The ocean is just an ocean again. For now.",
      ghostRuns >= 3
        ? `${ghostRuns} ghost transits. The enemy never confirmed you were there. A campaign fought in negative space.`
        : crewLost === 0
        ? "Full crew complement. Every name that went down came back up."
        : `The boat surfaces with ${crewLost} fewer than it carried down. The sea extracts its toll.`,
      hasArtifact
        ? "NOVEMBER-7's black box is in ORPHEUS custody. Whatever it contains will rewrite the mission parameters for every boat that follows."
        : "The signal source is neutralized. The intelligence gap remains. Someone else will have to go back for NOVEMBER-7.",
    );
  }

  // Use authored debrief narrative from final zone if available
  const narrativeLines = debrief?.narrativeLines ?? [];

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <span>Extraction Complete</span>
        <span className={styles.panelHeaderRight}>Operation Silent Lattice</span>
      </div>

      <div className={styles.panelBody}>
        <div className={styles.endingBlock}>
          <div className={styles.endingTitleWin}>{endingTitle}</div>
        </div>

        {narrativeLines.length > 0 && (
          <div className={styles.endingNarrative}>
            {narrativeLines.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        )}

        <div className={styles.endingNarrative}>
          {endingLines.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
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
              <span className={styles.statLabel}>Crew Lost</span>
              <span className={styles.statValue}>{run.crewLostTotal}</span>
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

        {/* Route consequence summary — what kind of captain were you? */}
        {rc && (
          <div className={styles.consequenceList}>
            {rc.ghostRunCount > 0 && (
              <span className={styles.consequenceTagGood}>Ghost Runs: {rc.ghostRunCount}</span>
            )}
            {rc.corridorBurned && (
              <span className={styles.consequenceTagWarn}>Corridor Burned</span>
            )}
            {rc.artifactRecovered && (
              <span className={styles.consequenceTagMystery}>NOVEMBER-7 Recovered</span>
            )}
            {rc.totalKills >= 12 && (
              <span className={styles.consequenceTagDanger}>High Kill Count: {rc.totalKills}</span>
            )}
            {rc.cleanZoneStreak >= 3 && (
              <span className={styles.consequenceTagGood}>Clean Streak: {rc.cleanZoneStreak}</span>
            )}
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
