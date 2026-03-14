"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./RadarTutorialOverlay.module.css";
import type { TutorialProgress, TutorialSection } from "@/lib/game/types";
import { SECTION_LABELS } from "@/lib/game/tutorial-steps";

// ─── Key name mapping for display ─────────────────────────────────────────────

const KEY_DISPLAY: Record<string, string> = {
  " ": "SPACE",
  SPACE: "SPACE",
  space: "SPACE",
};

// ─── Action name mapping for blocked feedback ────────────────────────────────

const ACTION_LABELS: Record<string, string> = {
  PING: "Ping",
  LOCK_TARGET: "Lock",
  FIRE: "Fire",
  QUIET: "Quiet",
  SET_SPEED: "Speed",
  TURN: "Turn",
  KNUCKLE_TURN: "Knuckle",
  TOGGLE_PASSIVE_SONAR: "Passive",
  CHANGE_DEPTH: "Depth",
  DEPLOY_DECOY: "Decoy",
  TERMINAL_INPUT: "Terminal",
  BOTTOM_SIT: "Bottom Sit",
  EMERGENCY_BLOW: "Emergency Blow",
  FIRE_NOISEMAKER: "Noisemaker",
};

// ─── Props ────────────────────────────────────────────────────────────────────

interface RadarTutorialOverlayProps {
  tutorialProgress: TutorialProgress;
  radarPrompt?: {
    text: string;
    subtext?: string;
    position?: "top" | "center" | "bottom";
    style?: "action" | "observe" | "warning";
  } | null;
  highlightKeys?: string[];
  totalSteps: number;
  isStepComplete: boolean;
  blockedAction?: string | null;
  blockedAtTick?: number;
  celebratingSection?: string | null;
}

// ─── Style helpers ────────────────────────────────────────────────────────────

type PromptStyle = "action" | "observe" | "warning";

const PANEL_STYLE_CLASS: Record<PromptStyle, string> = {
  action: styles.styleAction,
  observe: styles.styleObserve,
  warning: styles.styleWarning,
};

const TEXT_STYLE_CLASS: Record<PromptStyle, string> = {
  action: styles.promptTextAction,
  observe: styles.promptTextObserve,
  warning: styles.promptTextWarning,
};

const BADGE_STYLE_CLASS: Record<PromptStyle, string> = {
  action: styles.keyBadgeAction,
  observe: styles.keyBadgeObserve,
  warning: styles.keyBadgeWarning,
};

type PromptPosition = "top" | "center" | "bottom";

const POSITION_CLASS: Record<PromptPosition, string> = {
  top: styles.promptTop,
  center: styles.promptCenter,
  bottom: styles.promptBottom,
};

const BADGE_POSITION_CLASS: Record<PromptPosition, string> = {
  top: styles.keyBadgesTop,
  center: styles.keyBadgesCenter,
  bottom: styles.keyBadgesBottom,
};

// ─── Component ────────────────────────────────────────────────────────────────

export function RadarTutorialOverlay({
  tutorialProgress,
  radarPrompt,
  highlightKeys,
  totalSteps,
  isStepComplete,
  blockedAction,
  blockedAtTick,
  celebratingSection,
}: RadarTutorialOverlayProps) {
  // ── Blocked action feedback ──
  const [blockedLabel, setBlockedLabel] = useState<string | null>(null);
  const prevBlockedTickRef = useRef(blockedAtTick ?? 0);

  useEffect(() => {
    if (!blockedAction || blockedAtTick === prevBlockedTickRef.current) return;
    prevBlockedTickRef.current = blockedAtTick ?? 0;

    const label = ACTION_LABELS[blockedAction] ?? blockedAction;
    setBlockedLabel(label);

    const timer = setTimeout(() => setBlockedLabel(null), 1200);
    return () => clearTimeout(timer);
  }, [blockedAction, blockedAtTick]);

  // ── Celebration banner ──
  const [showCelebration, setShowCelebration] = useState<string | null>(null);
  const prevCelebrationRef = useRef<string | null>(null);

  useEffect(() => {
    if (
      !celebratingSection ||
      celebratingSection === prevCelebrationRef.current
    )
      return;
    prevCelebrationRef.current = celebratingSection;

    const label =
      SECTION_LABELS[celebratingSection as TutorialSection] ??
      celebratingSection;
    setShowCelebration(label);

    const timer = setTimeout(() => setShowCelebration(null), 2500);
    return () => clearTimeout(timer);
  }, [celebratingSection]);

  // ── Visibility gate ──
  const hasContent =
    radarPrompt != null || blockedLabel != null || showCelebration != null;

  if (tutorialProgress.mode !== "guided" || !hasContent) {
    return null;
  }

  // ── Derived values ──
  const style: PromptStyle = radarPrompt?.style ?? "action";
  const position = radarPrompt?.position ?? "center";
  const progressPct =
    totalSteps > 0
      ? (tutorialProgress.currentStepIndex / totalSteps) * 100
      : 0;

  return (
    <div className={styles.wrapper}>
      {/* Step progress indicator (top-right) */}
      <div className={styles.stepProgress}>
        <div className={styles.stepLabel}>
          STEP {tutorialProgress.currentStepIndex + 1}/{totalSteps}
        </div>
        <div className={styles.stepBar}>
          <div
            className={styles.stepBarFill}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Celebration banner */}
      {showCelebration && (
        <div className={styles.celebrationBanner} key={showCelebration}>
          <div className={styles.celebrationText}>
            {showCelebration} TRAINING COMPLETE
          </div>
        </div>
      )}

      {/* Primary instruction panel */}
      {radarPrompt && !isStepComplete && (
        <div
          className={`${styles.promptPanel} ${POSITION_CLASS[position]} ${PANEL_STYLE_CLASS[style]}`}
          key={`prompt-${tutorialProgress.currentStepIndex}`}
        >
          <div className={`${styles.promptText} ${TEXT_STYLE_CLASS[style]}`}>
            {radarPrompt.text}
          </div>
          {radarPrompt.subtext && (
            <div className={styles.promptSubtext}>{radarPrompt.subtext}</div>
          )}
        </div>
      )}

      {/* Key badges */}
      {!isStepComplete &&
        highlightKeys &&
        highlightKeys.length > 0 &&
        radarPrompt && (
          <div
            className={`${styles.keyBadgesRow} ${BADGE_POSITION_CLASS[position]}`}
          >
            {highlightKeys.map((key) => (
              <span
                key={key}
                className={`${styles.keyBadge} ${BADGE_STYLE_CLASS[style]}`}
              >
                {KEY_DISPLAY[key] ?? key.toUpperCase()}
              </span>
            ))}
          </div>
        )}

      {/* Blocked action feedback */}
      {blockedLabel && (
        <div
          className={styles.blockedFeedback}
          key={`blocked-${blockedAtTick}`}
        >
          &#10007; {blockedLabel} not yet
        </div>
      )}

      {/* Step completion */}
      {isStepComplete && (
        <div className={styles.completionMark}>&#10003; Complete</div>
      )}
    </div>
  );
}
