"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./TutorialOverlay.module.css";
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
};

// ─── Props ────────────────────────────────────────────────────────────────────

interface TutorialOverlayProps {
  tutorialProgress: TutorialProgress;
  currentInstruction: string;
  currentDetail: string[];
  highlightKeys?: string[];
  highlightGauge?: string;
  tacticalWhy?: string[];
  totalSteps: number;
  isStepComplete: boolean;
  blockedAction?: string | null;
  blockedAtTick?: number;
  celebratingSection?: string | null;
}

// ─── Toast state for supervised mode ──────────────────────────────────────────

interface ToastItem {
  id: number;
  kind: "nudge" | "recall" | "retry" | "validation";
  message: string[];
}

let toastIdCounter = 0;

// ─── Component ────────────────────────────────────────────────────────────────

export function TutorialOverlay({
  tutorialProgress,
  currentInstruction,
  currentDetail,
  highlightKeys,
  tacticalWhy,
  totalSteps,
  isStepComplete,
  blockedAction,
  blockedAtTick,
  celebratingSection,
}: TutorialOverlayProps) {
  // ── Supervised mode toast management ──
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const prevToastTickRef = useRef(tutorialProgress.latestToast?.tick ?? 0);

  // ── Blocked action feedback ──
  const [blockedLabel, setBlockedLabel] = useState<string | null>(null);
  const prevBlockedTickRef = useRef(blockedAtTick ?? 0);

  // Show blocked action feedback when a new block occurs
  useEffect(() => {
    if (!blockedAction || blockedAtTick === prevBlockedTickRef.current) return;
    prevBlockedTickRef.current = blockedAtTick ?? 0;

    const label = ACTION_LABELS[blockedAction] ?? blockedAction;
    setBlockedLabel(label);

    const timer = setTimeout(() => setBlockedLabel(null), 1200);
    return () => clearTimeout(timer);
  }, [blockedAction, blockedAtTick]);

  // When latestToast changes in supervised mode, add a toast
  useEffect(() => {
    if (tutorialProgress.mode !== "supervised") return;
    if (!tutorialProgress.latestToast) return;
    if (tutorialProgress.latestToast.tick === prevToastTickRef.current) return;
    prevToastTickRef.current = tutorialProgress.latestToast.tick;

    const id = ++toastIdCounter;
    const newToast: ToastItem = {
      id,
      kind: tutorialProgress.latestToast.kind,
      message: tutorialProgress.latestToast.lines,
    };

    setToasts((prev) => {
      const next = [...prev, newToast];
      if (next.length > 2) return next.slice(-2);
      return next;
    });

    const timer = setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 6000);

    return () => clearTimeout(timer);
  }, [tutorialProgress.latestToast, tutorialProgress.mode]);

  // ── Celebration banner ──
  const [showCelebration, setShowCelebration] = useState<string | null>(null);
  const prevCelebrationRef = useRef<string | null>(null);

  useEffect(() => {
    if (!celebratingSection || celebratingSection === prevCelebrationRef.current) return;
    prevCelebrationRef.current = celebratingSection;

    const label = SECTION_LABELS[celebratingSection as TutorialSection] ?? celebratingSection;
    setShowCelebration(label);

    const timer = setTimeout(() => setShowCelebration(null), 2500);
    return () => clearTimeout(timer);
  }, [celebratingSection]);

  // ── Guided mode ──
  if (tutorialProgress.mode === "guided") {
    if (!currentInstruction) return null;

    const progressPct = totalSteps > 0
      ? ((tutorialProgress.currentStepIndex) / totalSteps) * 100
      : 0;
    const latestToast = tutorialProgress.latestToast;
    const showGuidedToast = latestToast && (latestToast.kind === "retry" || latestToast.kind === "validation");

    return (
      <div className={styles.guidedPanel}>
        {/* Celebration banner */}
        {showCelebration && (
          <div className={styles.celebrationBanner} key={showCelebration}>
            <div className={styles.celebrationText}>
              {showCelebration} TRAINING COMPLETE
            </div>
          </div>
        )}

        {/* Progress bar */}
        <div className={styles.progressBar}>
          <div
            className={styles.progressFill}
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Step counter */}
        <div className={styles.stepCounter}>
          TRAINING STEP {tutorialProgress.currentStepIndex + 1} / {totalSteps}
        </div>

        {/* Instruction */}
        <div className={styles.instruction} key={`instr-${tutorialProgress.currentStepIndex}`}>
          {isStepComplete ? "Proceeding..." : currentInstruction}
        </div>

        {/* Detail lines */}
        {!isStepComplete && currentDetail.length > 0 && (
          <div className={styles.detailList}>
            {currentDetail.map((line, i) => (
              <div key={i} className={styles.detailLine}>
                {line}
              </div>
            ))}
          </div>
        )}

        {!isStepComplete && (tutorialProgress.retryCount > 0 || tutorialProgress.skipAvailable) && (
          <div className={styles.guidedMetaRow}>
            {tutorialProgress.retryCount > 0 && (
              <div className={styles.guidedMetaItem}>
                RETRY {tutorialProgress.retryCount} / 3
              </div>
            )}
            {tutorialProgress.skipAvailable && (
              <div className={styles.guidedMetaItem}>
                TYPE SKIP TO MOVE ON
              </div>
            )}
          </div>
        )}

        {/* Key badges */}
        {!isStepComplete && highlightKeys && highlightKeys.length > 0 && (
          <div className={styles.keyBadges}>
            {highlightKeys.map((key) => (
              <span key={key} className={styles.keyBadge}>
                {KEY_DISPLAY[key] ?? key.toUpperCase()}
              </span>
            ))}
          </div>
        )}

        {!isStepComplete && showGuidedToast && (
          <div className={styles.guidedAssist}>
            {latestToast.lines.map((line, i) => (
              <div key={i} className={styles.guidedAssistLine}>
                {line}
              </div>
            ))}
          </div>
        )}

        {/* Blocked action feedback */}
        {blockedLabel && (
          <div className={styles.blockedFeedback} key={`blocked-${blockedAtTick}`}>
            <span className={styles.blockedX}>&#10007;</span>
            {blockedLabel} not available yet
            {highlightKeys && highlightKeys.length > 0 && (
              <span className={styles.blockedHint}>
                — try {highlightKeys.map((k) => KEY_DISPLAY[k] ?? k.toUpperCase()).join(" or ")}
              </span>
            )}
          </div>
        )}

        {!isStepComplete && tacticalWhy && tacticalWhy.length > 0 && (
          <div className={styles.whyPrompt}>
            Press ? for why this matters.
          </div>
        )}

        {/* Completion checkmark */}
        {isStepComplete && (
          <div className={styles.completionMark}>
            &#10003; Complete
          </div>
        )}
      </div>
    );
  }

  // ── Supervised mode: toast notifications ──
  if (tutorialProgress.mode === "supervised" && toasts.length > 0) {
    return (
      <div className={styles.toastContainer}>
        {toasts.map((toast) => (
          <div key={toast.id} className={styles.toast}>
            <div className={styles.toastPrefix}>
              {toast.kind === "recall" ? "ORPHEUS RECALL:" : "ORPHEUS HINT:"}
            </div>
            <div className={styles.toastMessage}>
              {toast.message.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  return null;
}
