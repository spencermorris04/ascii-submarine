"use client";

import type { TutorialProgress } from "@/lib/game/types";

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

export function RadarTutorialOverlay(props: RadarTutorialOverlayProps) {
  // Placeholder — full implementation in Unit 2
  return null;
}
