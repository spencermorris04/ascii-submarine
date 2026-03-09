"use client";

import { useEffect, useRef } from "react";

import styles from "./SubmarineGame.module.css";
import type { CrewCommsEntry, CrewMember, GameAction, GameState, StationId } from "@/lib/game/types";
import {
  deriveCondition,
  deriveCrewStress,
  STATIONS,
  STATION_LABELS,
  TRAIT_DESCRIPTIONS,
} from "@/lib/game/crew";

function StatBar({
  label,
  value,
  max = 100,
  color,
  invert,
}: {
  label: string;
  value: number;
  max?: number;
  color: string;
  invert?: boolean;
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

function StationCard({
  state,
  station,
}: {
  state: GameState;
  station: StationId;
}) {
  const status = state.crewRoster.stationStatus[station];
  const operator = state.crewRoster.members.find((member) => member.id === status.operatorId) ?? null;
  const ready = Math.round(status.readiness);
  const pressure = Math.round(status.pressure);
  const cardClass =
    pressure > 75 || ready < 30
      ? `${styles.stationCard} ${styles.stationCardCritical}`
      : pressure > 50 || ready < 50
        ? `${styles.stationCard} ${styles.stationCardWarn}`
        : styles.stationCard;

  return (
    <div className={cardClass}>
      <div className={styles.stationCardHeader}>
        <span>{STATION_LABELS[station]}</span>
        <span>{operator?.name ?? "UNMANNED"}</span>
      </div>
      <StatBar label="RDY" value={ready} color="rgba(120,255,195,0.82)" />
      <StatBar label="LOAD" value={pressure} color="rgba(255,170,80,0.82)" invert />
      <div className={styles.stationCardFooter}>
        <span>{operator ? operator.role.toUpperCase() : "NO WATCH"}</span>
        <span>{operator ? deriveCondition(operator).toUpperCase() : "WEAK"}</span>
      </div>
    </div>
  );
}

function CrewCard({
  state,
  member,
  onTalk,
  onReassign,
}: {
  state: GameState;
  member: CrewMember;
  onTalk: () => void;
  onReassign: (station: StationId | null) => void;
}) {
  const condition = deriveCondition(member);
  const isDead = !member.alive;
  const readiness = member.station ? Math.round(state.crewRoster.stationStatus[member.station].readiness) : Math.max(0, 100 - Math.round(member.fatigue));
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
          {isDead ? " [KIA]" : ""}
        </span>
        <span className={styles.crewCardRole}>{member.role}</span>
      </div>

      {!isDead && (
        <>
          <div className={styles.crewCardTrait}>
            {member.trait}
            <span className={styles.crewTraitDesc} title={TRAIT_DESCRIPTIONS[member.trait]}>
              {" "}
              - {TRAIT_DESCRIPTIONS[member.trait]}
            </span>
          </div>

          <div className={styles.crewCardMetaRow}>
            <span>{member.station ? STATION_LABELS[member.station] : "OFF WATCH"}</span>
            <span>RDY {readiness}</span>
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
              onChange={(event) => {
                const value = event.target.value;
                onReassign(value === "rest" ? null : (value as StationId));
              }}
            >
              <option value="rest">OFF WATCH</option>
              {STATIONS.map((station) => (
                <option key={station} value={station}>
                  {STATION_LABELS[station]}
                </option>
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

export function CrewPanel({
  state,
  onAction,
}: {
  state: GameState;
  onAction: (action: GameAction) => void;
}) {
  const roster = state.crewRoster;
  const aliveCrew = roster.members.filter((member) => member.alive);
  const stress = Math.round(deriveCrewStress(roster));
  const commsEndRef = useRef<HTMLDivElement | null>(null);
  const lastEntry = roster.commsLog[roster.commsLog.length - 1];
  const pendingOptions = lastEntry?.options;

  useEffect(() => {
    commsEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [roster.commsLog.length]);

  return (
    <div className={styles.crewPanel}>
      <div className={styles.watchSummary}>
        <div className={styles.watchSummaryBlock}>
          <span>WATCH</span>
          <strong>{aliveCrew.length}/{roster.members.length}</strong>
        </div>
        <div className={styles.watchSummaryBlock}>
          <span>HEAT</span>
          <strong>{Math.round(roster.commandHeat)}</strong>
        </div>
        <div className={styles.watchSummaryBlock}>
          <span>DAMAGE CTRL</span>
          <strong>{Math.round(roster.damageControl)}</strong>
        </div>
        <div className={styles.watchSummaryBlock}>
          <span>CREW STRESS</span>
          <strong>{stress}</strong>
        </div>
      </div>

      {roster.activeDilemma && (
        <div className={`${styles.crewIncidentBanner} ${roster.activeDilemma.urgent ? styles.crewIncidentUrgent : ""}`}>
          <span>{roster.activeDilemma.urgent ? "URGENT" : "WATCH"}</span>
          <strong>{roster.activeDilemma.text}</strong>
        </div>
      )}

      <div className={styles.stationGrid}>
        {STATIONS.map((station) => (
          <StationCard key={station} state={state} station={station} />
        ))}
      </div>

      <div className={styles.crewSectionHeader}>
        <span>WATCH BILL</span>
        <span>{aliveCrew.filter((member) => member.station === null).length} OFF WATCH</span>
      </div>

      <div className={styles.crewHealthGrid}>
        {roster.members.map((member) => (
          <CrewCard
            key={member.id}
            state={state}
            member={member}
            onTalk={() => onAction({ type: "CREW_COMMS_START", crewId: member.id })}
            onReassign={(station) => onAction({ type: "REASSIGN_CREW", crewId: member.id, station })}
          />
        ))}
      </div>

      <div className={styles.crewCommsDock}>
        <div className={styles.crewSectionHeader}>
          <span>WATCH COMMS</span>
          <span>{roster.activeDilemma ? "ACTION REQUIRED" : "OPEN CHANNEL"}</span>
        </div>
        <div className={styles.commsLog}>
          {roster.commsLog.length === 0 && (
            <div className={styles.commsEmpty}>
              No active chatter. Check in with the watch before it checks in with you.
            </div>
          )}
          {roster.commsLog.map((entry) => (
            <CommsMessage key={entry.id} entry={entry} />
          ))}
          <div ref={commsEndRef} />
        </div>

        {pendingOptions && pendingOptions.length > 0 ? (
          <div className={styles.commsOptions}>
            {pendingOptions.map((option, index) => (
              <button
                key={`${option.label}-${index}`}
                type="button"
                className={styles.commsOptionBtn}
                onClick={() => {
                  if (lastEntry?.id.startsWith("dilemma-") && roster.activeDilemma) {
                    onAction({ type: "RESOLVE_DILEMMA", optionIndex: index });
                  } else {
                    onAction({ type: "CREW_COMMS_RESPOND", optionIndex: index });
                  }
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        ) : (
          <div className={styles.commsTalkBar}>
            <span className={styles.commsTalkLabel}>Check in:</span>
            {aliveCrew.map((member) => (
              <button
                key={member.id}
                type="button"
                className={styles.commsTalkBtn}
                onClick={() => onAction({ type: "CREW_COMMS_START", crewId: member.id })}
              >
                {member.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
