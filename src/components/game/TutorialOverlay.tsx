"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./TutorialOverlay.module.css";
import type { TutorialProgress } from "@/lib/game/types";

// ─── Key name mapping for display ─────────────────────────────────────────────

const KEY_DISPLAY: Record<string, string> = {
  " ": "SPACE",
  SPACE: "SPACE",
};

// ─── Props ────────────────────────────────────────────────────────────────────

interface TutorialOverlayProps {
  tutorialProgress: TutorialProgress;
  currentInstruction: string;
  currentDetail: string[];
  highlightKeys?: string[];
  highlightGauge?: string;
  totalSteps: number;
  isStepComplete: boolean;
}

// ─── Toast state for supervised mode ──────────────────────────────────────────

interface ToastItem {
  id: number;
  message: string[];
}

let toastIdCounter = 0;

// ─── Component ────────────────────────────────────────────────────────────────

export function TutorialOverlay({
  tutorialProgress,
  currentInstruction,
  currentDetail,
  highlightKeys,
  totalSteps,
  isStepComplete,
}: TutorialOverlayProps) {
  // ── Supervised mode toast management ──
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const prevNudgeTickRef = useRef(tutorialProgress.nudgeTick);

  // When nudgeTick changes in supervised mode, add a toast
  useEffect(() => {
    if (tutorialProgress.mode !== "supervised") return;
    if (tutorialProgress.nudgeTick === prevNudgeTickRef.current) return;
    prevNudgeTickRef.current = tutorialProgress.nudgeTick;

    if (!currentInstruction) return;

    const id = ++toastIdCounter;
    const newToast: ToastItem = {
      id,
      message: currentDetail.length > 0 ? currentDetail : [currentInstruction],
    };

    setToasts((prev) => {
      // Keep max 2 toasts
      const next = [...prev, newToast];
      if (next.length > 2) return next.slice(-2);
      return next;
    });

    // Auto-remove after 6 seconds
    const timer = setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 6000);

    return () => clearTimeout(timer);
  }, [tutorialProgress.nudgeTick, tutorialProgress.mode, currentInstruction, currentDetail]);

  // ── Guided mode ──
  if (tutorialProgress.mode === "guided") {
    // Defensive: don't render if no instruction available
    if (!currentInstruction) return null;

    const progressPct = totalSteps > 0
      ? ((tutorialProgress.currentStepIndex) / totalSteps) * 100
      : 0;

    return (
      <div className={styles.guidedPanel}>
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
            <div className={styles.toastPrefix}>ORPHEUS HINT:</div>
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
