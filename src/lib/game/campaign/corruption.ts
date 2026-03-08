/**
 * Corruption system — pure functions for applying corruption effects.
 *
 * Corruption ranges 0-100 and causes increasingly severe mechanical and
 * visual distortions as it rises through thresholds.
 */

// ─── Corruption thresholds ────────────────────────────────────────────────────

export type CorruptionTier = "none" | "low" | "mid" | "high" | "critical";

export function getCorruptionTier(corruption: number): CorruptionTier {
  if (corruption < 20) return "none";
  if (corruption < 40) return "low";
  if (corruption < 60) return "mid";
  if (corruption < 80) return "high";
  return "critical";
}

// ─── Radar corruption (character substitution) ───────────────────────────────

const GLITCH_CHARS = "░▓▒█▄▀▌▐│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌";

export function applyCorruptionToRadar(
  output: string,
  corruption: number,
  rng: () => number,
): string {
  if (corruption < 20) return output;

  const rate =
    corruption < 40 ? 0.01 :
    corruption < 60 ? 0.04 :
    corruption < 80 ? 0.10 :
    0.20;

  const chars = output.split("");
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === "\n" || chars[i] === " ") continue;
    if (rng() < rate) {
      chars[i] = GLITCH_CHARS[Math.floor(rng() * GLITCH_CHARS.length)];
    }
  }

  // At high corruption, occasionally shift entire rows
  if (corruption >= 60) {
    const lines = chars.join("").split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (rng() < (corruption >= 80 ? 0.08 : 0.03)) {
        const shift = Math.floor(rng() * 5) - 2;
        if (shift > 0) {
          lines[i] = " ".repeat(shift) + lines[i].slice(0, -shift);
        } else if (shift < 0) {
          lines[i] = lines[i].slice(-shift) + " ".repeat(-shift);
        }
      }
    }
    return lines.join("\n");
  }

  return chars.join("");
}

// ─── Terminal response corruption ─────────────────────────────────────────────

const CORRUPT_FRAGMENTS = [
  "the lattice remembers",
  "depth is a direction",
  "we heard you first",
  "the water speaks",
  "silence is not empty",
  "counting backwards",
  "the choir sings below",
  "do not surface",
  "it was always here",
  "the hull knows",
];

export function corruptTerminalResponse(
  response: string,
  corruption: number,
  rng: () => number,
): string {
  if (corruption < 40) return response;

  // Mid corruption: occasional word garbling
  if (corruption < 60) {
    const words = response.split(" ");
    for (let i = 0; i < words.length; i++) {
      if (rng() < 0.06 && words[i].length > 3) {
        // Reverse the word
        words[i] = words[i].split("").reverse().join("");
      }
    }
    return words.join(" ");
  }

  // High corruption: inject fragments
  if (corruption < 80) {
    if (rng() < 0.15) {
      const fragment = CORRUPT_FRAGMENTS[Math.floor(rng() * CORRUPT_FRAGMENTS.length)];
      const insertAt = Math.floor(rng() * response.length);
      return response.slice(0, insertAt) + " [" + fragment + "] " + response.slice(insertAt);
    }
    return response;
  }

  // Critical corruption: may replace entire response
  if (rng() < 0.20) {
    return CORRUPT_FRAGMENTS[Math.floor(rng() * CORRUPT_FRAGMENTS.length)].toUpperCase();
  }
  if (rng() < 0.3) {
    const fragment = CORRUPT_FRAGMENTS[Math.floor(rng() * CORRUPT_FRAGMENTS.length)];
    return response.slice(0, Math.floor(response.length / 2)) + "... " + fragment;
  }
  return response;
}

// ─── Status readout corruption ────────────────────────────────────────────────

export function getCorruptedValue(
  realValue: number,
  corruption: number,
  rng: () => number,
): number {
  if (corruption < 60) return realValue;

  const maxDeviation =
    corruption < 80 ? 0.08 :
    0.20;

  if (rng() < 0.3) {
    return Math.round(realValue * (1 + (rng() * 2 - 1) * maxDeviation));
  }
  return realValue;
}
