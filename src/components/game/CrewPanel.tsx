"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./SubmarineGame.module.css";
import type { CrewCommsEntry, CrewMember, GameAction, GameState, StationId } from "@/lib/game/types";
import { deriveCondition, TRAIT_DESCRIPTIONS } from "@/lib/game/crew";

type CrewTab = "health" | "comms";

const STATION_LABELS: Record<StationId, string> = {
  sonar: "SONAR",
  torpedo: "TORPEDO",
  helm: "HELM",
  reactor: "REACTOR",
  sickbay: "SICKBAY",
};

// ─── Fatigue / Morale / Injury bar ──────────────────────────────────────────

function StatBar({ label, value, max = 100, color, invert }: {
  label: string;
  value: number;
  max?: number;
  color: string;
  invert?: boolean; // true = higher is worse (fatigue, injury)
}) {
  const pct = Math.min(100, (value / max) * 100);
  const danger = invert ? pct > 60 : pct < 35;
  return (
    <div className={styles.crewStatBar}>
      <span className={styles.crewStatLabel}>{label}</span>
      <div className={styles.crewStatTrack}>
        <div
          className={`${styles.crewStatFill} ${danger ? styles.crewStatDanger : ""}`}
          style={{ width: `${pct}%`, backgroundColor: color }}
        />
      </div>
      <span className={styles.crewStatValue}>{Math.round(value)}</span>
    </div>
  );
}

// ─── Crew member card (Health tab) ──────────────────────────────────────────

function CrewCard({
  member,
  onTalk,
  onReassign,
}: {
  member: CrewMember;
  onTalk: () => void;
  onReassign: (station: StationId | null) => void;
}) {
  const condition = deriveCondition(member);
  const isDead = !member.alive;

  const cardClass = isDead
    ? `${styles.crewHealthCard} ${styles.crewHealthCardDead}`
    : condition === "healthy"
      ? styles.crewHealthCard
      : `${styles.crewHealthCard} ${styles.crewHealthCardWarn}`;

  return (
    <div className={cardClass}>
      <div className={styles.crewCardHeader}>
        <span className={styles.crewCardName}>
          {member.name}
          {isDead && " [KIA]"}
        </span>
        <span className={styles.crewCardRole}>{member.role}</span>
      </div>

      {!isDead && (
        <>
          <div className={styles.crewCardTrait}>
            {member.trait}
            <span className={styles.crewTraitDesc} title={TRAIT_DESCRIPTIONS[member.trait]}>
              — {TRAIT_DESCRIPTIONS[member.trait]}
            </span>
          </div>

          <div className={styles.crewCardBars}>
            <StatBar label="FAT" value={member.fatigue} color="rgba(255,200,80,0.8)" invert />
            <StatBar label="MOR" value={member.morale} color="rgba(100,200,255,0.8)" />
            {member.injury > 0 && (
              <StatBar label="INJ" value={member.injury} color="rgba(255,100,80,0.8)" invert />
            )}
            {member.corruptionExposure > 5 && (
              <StatBar
                label="COR"
                value={member.corruptionExposure}
                max={member.corruptionThreshold}
                color="rgba(180,80,255,0.8)"
                invert
              />
            )}
          </div>

          <div className={styles.crewCardStation}>
            <select
              value={member.station ?? "rest"}
              onChange={(e) => {
                const val = e.target.value;
                onReassign(val === "rest" ? null : val as StationId);
              }}
            >
              <option value="rest">REST</option>
              {(Object.keys(STATION_LABELS) as StationId[]).map((s) => (
                <option key={s} value={s}>{STATION_LABELS[s]}</option>
              ))}
            </select>
            <button type="button" className={styles.crewTalkBtn} onClick={onTalk}>
              Talk
            </button>
          </div>

          {condition !== "healthy" && (
            <div className={styles.crewConditionTag}>{condition.toUpperCase()}</div>
          )}
        </>
      )}
    </div>
  );
}

// ─── Comms message ──────────────────────────────────────────────────────────

function CommsMessage({ entry }: { entry: CrewCommsEntry }) {
  const speakerClass =
    entry.speaker === "captain"
      ? styles.commsSpeakerCaptain
      : entry.speaker === "orpheus"
        ? styles.commsSpeakerOrpheus
        : styles.commsSpeakerCrew;

  const label =
    entry.speaker === "captain"
      ? "YOU"
      : entry.speaker === "orpheus"
        ? "ORPHEUS"
        : entry.crewName ?? "CREW";

  return (
    <div className={styles.commsMessage}>
      <span className={speakerClass}>{label}</span>
      <span className={styles.commsText}>{entry.text}</span>
    </div>
  );
}

// ─── Main CrewPanel ─────────────────────────────────────────────────────────

export function CrewPanel({
  state,
  onAction,
}: {
  state: GameState;
  onAction: (a: GameAction) => void;
}) {
  const [tab, setTab] = useState<CrewTab>("health");
  const commsEndRef = useRef<HTMLDivElement | null>(null);
  const roster = state.crewRoster;
  const aliveCrew = roster.members.filter((m) => m.alive);
  const hasDilemma = roster.activeDilemma !== null;
  const activeTab: CrewTab = hasDilemma ? "comms" : tab;

  // Auto-scroll comms
  useEffect(() => {
    commsEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [roster.commsLog.length]);

  // Get last comms entry with options (for displaying response buttons)
  const lastEntry = roster.commsLog[roster.commsLog.length - 1];
  const pendingOptions = lastEntry?.options;

  return (
    <div className={styles.crewPanel}>
      {/* Tab bar */}
      <div className={styles.crewTabBar}>
        <button
          type="button"
          className={`${styles.crewTab} ${activeTab === "health" ? styles.crewTabActive : ""}`}
          onClick={() => setTab("health")}
        >
          Health
        </button>
        <button
          type="button"
          className={`${styles.crewTab} ${activeTab === "comms" ? styles.crewTabActive : ""} ${hasDilemma ? styles.crewTabAlert : ""}`}
          onClick={() => setTab("comms")}
        >
          Comms{hasDilemma ? " !" : ""}
        </button>
        <div className={styles.crewTabSpacer} />
        <span className={styles.crewCount}>
          {aliveCrew.length}/{roster.members.length}
        </span>
      </div>

      {/* Health tab */}
      {activeTab === "health" && (
        <div className={styles.crewHealthGrid}>
          {roster.members.map((member) => (
            <CrewCard
              key={member.id}
              member={member}
              onTalk={() => {
                onAction({ type: "CREW_COMMS_START", crewId: member.id });
                setTab("comms");
              }}
              onReassign={(station) => {
                onAction({ type: "REASSIGN_CREW", crewId: member.id, station });
              }}
            />
          ))}
        </div>
      )}

      {/* Comms tab */}
      {activeTab === "comms" && (
        <div className={styles.crewCommsPanel}>
          <div className={styles.commsLog}>
            {roster.commsLog.length === 0 && (
              <div className={styles.commsEmpty}>
                No messages. Talk to a crew member from the Health tab.
              </div>
            )}
            {roster.commsLog.map((entry) => (
              <CommsMessage key={entry.id} entry={entry} />
            ))}
            <div ref={commsEndRef} />
          </div>

          {/* Response options */}
          {pendingOptions && pendingOptions.length > 0 && (
            <div className={styles.commsOptions}>
              {pendingOptions.map((opt, i) => (
                <button
                  key={i}
                  type="button"
                  className={styles.commsOptionBtn}
                  onClick={() => {
                    // Is this a dilemma option or a conversation option?
                    if (lastEntry?.id.startsWith("dilemma-") && roster.activeDilemma) {
                      onAction({ type: "RESOLVE_DILEMMA", optionIndex: i });
                      // Clear options from the entry locally (reducer will handle state)
                    } else {
                      onAction({ type: "CREW_COMMS_RESPOND", optionIndex: i });
                    }
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {/* Quick-talk buttons when no active conversation */}
          {!pendingOptions && aliveCrew.length > 0 && (
            <div className={styles.commsTalkBar}>
              <span className={styles.commsTalkLabel}>Talk to:</span>
              {aliveCrew.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={styles.commsTalkBtn}
                  onClick={() => onAction({ type: "CREW_COMMS_START", crewId: m.id })}
                >
                  {m.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
