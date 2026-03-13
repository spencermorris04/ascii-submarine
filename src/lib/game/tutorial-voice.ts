import type { TutorialSection } from "./types";

export type TutorialVoiceEvent =
  | "stepComplete"
  | "stepFailed"
  | "sectionComplete"
  | "blocked"
  | "stuck"
  | "nudge"
  | "recall"
  | "validation";

export interface TutorialVoiceContext {
  seed: number;
  tick: number;
  retryCount?: number;
  skillRating?: number;
  currentSection?: TutorialSection | null;
  completedSections?: TutorialSection[];
  reason?: string | null;
}

function hashText(text: string) {
  let value = 0;
  for (let i = 0; i < text.length; i += 1) {
    value = (value * 33 + text.charCodeAt(i)) >>> 0;
  }
  return value;
}

function seededIndex(length: number, context: TutorialVoiceContext, salt: string) {
  if (length <= 1) return 0;
  const seed =
    context.seed +
    context.tick * 31 +
    (context.retryCount ?? 0) * 17 +
    Math.round((context.skillRating ?? 0.5) * 100) * 13 +
    hashText(salt) +
    hashText(context.currentSection ?? "") +
    hashText(context.reason ?? "");
  return Math.abs(seed) % length;
}

function pick(lines: string[], context: TutorialVoiceContext, salt: string) {
  return lines[seededIndex(lines.length, context, salt)];
}

const SECTION_REFERENCES: Partial<Record<TutorialSection, string>> = {
  movement: "Keep the boat steady and the math becomes kinder.",
  combat: "This is why fire control cares about discipline.",
  stealth: "Remember what I said about noise. This is why.",
  crew: "A good boat is a crew, not a hull.",
  evasion: "A destroyer only needs one clean pass.",
  extraction: "Getting home still counts as tactics.",
};

export function getOrpheusLine(
  event: TutorialVoiceEvent,
  context: TutorialVoiceContext,
): string {
  switch (event) {
    case "stepComplete": {
      const lines = [
        "Textbook. I'll pretend I'm not impressed.",
        "Good. That was clean enough to log without commentary.",
        "Well executed, Captain.",
        "You are making this look easier than it is.",
      ];
      return pick(lines, context, event);
    }

    case "stepFailed": {
      const escalation =
        (context.retryCount ?? 0) >= 2
          ? "Breathe. Reset. We do this properly or not at all."
          : "Let's try that again.";

      const reasonTail =
        context.reason === "too-far"
          ? "Close the range before you trust the shot."
          : context.reason === "wrong-angle"
            ? "Keep the target on the bow and the solution will hold."
            : context.reason === "too-noisy"
              ? "You are broadcasting panic. Quiet the boat first."
              : context.reason === "avoidable-damage"
                ? "Hull breaches are an avoidable habit."
                : "One more pass.";

      return `${escalation} ${reasonTail}`.trim();
    }

    case "sectionComplete": {
      const lines = [
        "Section complete. You've come a long way since orientation.",
        "Good. Another system learned, another future mistake avoided.",
        "Training block complete. The boat is starting to trust you.",
      ];
      const base = pick(lines, context, event);
      const tail = SECTION_REFERENCES[context.currentSection ?? "orientation"];
      return tail ? `${base} ${tail}` : base;
    }

    case "blocked": {
      const lines = [
        "Negative. One lesson at a time.",
        "Not yet. Stay with the drill.",
        "Hold that thought. We are still on the current procedure.",
      ];
      return pick(lines, context, event);
    }

    case "stuck": {
      const lines = [
        "You're hesitating. Use the prompt in front of you.",
        "No mystery here. Follow the procedure.",
        "This part is simpler than it feels. Trust the sequence.",
      ];
      return pick(lines, context, event);
    }

    case "nudge": {
      const lines = [
        "A reminder, before this becomes a problem.",
        "Small correction. I'd like to keep the hull intact.",
        "Friendly nudge. I charge extra for preventable disasters.",
      ];
      return pick(lines, context, event);
    }

    case "recall": {
      const lines = [
        "You know this one. Recall the drill.",
        "We've seen this before. Use it.",
        "Recognition test, Captain. Same lesson, live ammunition.",
      ];
      return pick(lines, context, event);
    }

    case "validation": {
      const lines = [
        "Close. Use the command vocabulary I gave you.",
        "Not quite. Precise words matter down here.",
        "The parser is literal, and so am I. Try again.",
      ];
      return pick(lines, context, event);
    }

    default:
      return "Proceed.";
  }
}
