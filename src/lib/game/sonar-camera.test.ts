import { describe, expect, it } from "vitest";

import { createInitialState } from "./engine";
import {
  INT_W,
  INT_H,
  captureSnapshot,
  bufferToRGBA,
  bufLine,
  bufFillPoly,
  bufSil,
  hash,
  countBrightPixels,
  bandStats,
  findOpenRegion,
  sampleRGBA,
  resolveImageStyle,
  XRAY_STYLE_CONFIG,
  type XRayStylePreset,
} from "./sonar-camera";
import type { GameState } from "./types";

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeState(overrides: Partial<{
  depth: "surface" | "periscope" | "deep" | "abyss";
  x: number;
  y: number;
  heading: number;
  tick: number;
}> = {}): GameState {
  const state = createInitialState(42);
  state.player.depth = overrides.depth ?? "deep";
  state.player.x = overrides.x ?? 50;
  state.player.y = overrides.y ?? 50;
  state.player.heading = overrides.heading ?? 0;
  if (overrides.tick !== undefined) state.tick = overrides.tick;
  return state;
}

// ─── Hash determinism ───────────────────────────────────────────────────────

describe("hash", () => {
  it("returns values in [0, 1)", () => {
    for (let i = 0; i < 1000; i++) {
      const h = hash(i);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
    }
  });

  it("is deterministic", () => {
    expect(hash(42)).toBe(hash(42));
    expect(hash(0)).toBe(hash(0));
    expect(hash(999999)).toBe(hash(999999));
  });

  it("produces varied output", () => {
    const values = new Set<number>();
    for (let i = 0; i < 100; i++) values.add(hash(i));
    expect(values.size).toBeGreaterThan(95);
  });
});

// ─── Buffer primitives ─────────────────────────────────────────────────────

describe("bufLine", () => {
  it("draws a horizontal line into the buffer", () => {
    const buf = new Float32Array(10 * 10);
    bufLine(buf, 10, 10, 2, 5, 7, 5, 0.8);
    for (let x = 2; x <= 7; x++) {
      expect(buf[5 * 10 + x]).toBeCloseTo(0.8, 5);
    }
    // Pixels outside the line are zero
    expect(buf[5 * 10 + 1]).toBe(0);
    expect(buf[5 * 10 + 8]).toBe(0);
  });

  it("clips to buffer bounds", () => {
    const buf = new Float32Array(10 * 10);
    // Line that goes out of bounds — should not throw
    bufLine(buf, 10, 10, -5, 5, 15, 5, 0.5);
    expect(buf[5 * 10 + 0]).toBe(0.5);
    expect(buf[5 * 10 + 9]).toBe(0.5);
  });

  it("uses max blending", () => {
    const buf = new Float32Array(10 * 10);
    buf[5 * 10 + 5] = 0.9;
    bufLine(buf, 10, 10, 4, 5, 6, 5, 0.3);
    // Should keep the higher value
    expect(buf[5 * 10 + 5]).toBeCloseTo(0.9, 5);
  });
});

describe("bufFillPoly", () => {
  it("fills a triangle", () => {
    const buf = new Float32Array(20 * 20);
    const triangle = [[10, 2], [2, 18], [18, 18]];
    bufFillPoly(buf, 20, 20, triangle, 0.7);

    const filled = countBrightPixels(buf, 0.5);
    expect(filled).toBeGreaterThan(50);
    // Center should be filled
    expect(buf[10 * 20 + 10]).toBeCloseTo(0.7, 5);
  });
});

describe("bufSil", () => {
  it("draws a silhouette with fill and outline", () => {
    const buf = new Float32Array(INT_W * INT_H);
    const square = [[-5, -5], [5, -5], [5, 5], [-5, 5]];
    bufSil(buf, INT_W, INT_H, square, 80, 60, 2, 0.5, 0.8);

    const filled = countBrightPixels(buf, 0.4);
    expect(filled).toBeGreaterThan(100);
    // Outline pixels should be at 0.8
    expect(buf[50 * INT_W + 70]).toBeCloseTo(0.8, 5); // left edge
  });
});

// ─── Capture snapshot ───────────────────────────────────────────────────────

describe("captureSnapshot", () => {
  it("produces a buffer of the correct size", () => {
    const state = makeState();
    const result = captureSnapshot(state, XRAY_STYLE_CONFIG.survey, 0);
    expect(result.buf.length).toBe(INT_W * INT_H);
    expect(result.rgba.length).toBe(INT_W * INT_H * 4);
  });

  it("is deterministic — same inputs produce identical output", () => {
    const state = makeState();
    const a = captureSnapshot(state, XRAY_STYLE_CONFIG.survey, 0);
    const b = captureSnapshot(state, XRAY_STYLE_CONFIG.survey, 0);
    expect(a.buf).toEqual(b.buf);
    expect(a.rgba).toEqual(b.rgba);
  });

  it("produces non-trivial output (not all black or all uniform)", () => {
    const state = makeState({ depth: "deep" });
    const result = captureSnapshot(state, XRAY_STYLE_CONFIG.survey, 0);
    const bright = countBrightPixels(result.buf, 0.05);
    const total = INT_W * INT_H;
    // Should have some bright and some dark pixels
    expect(bright).toBeGreaterThan(total * 0.05);
    expect(bright).toBeLessThan(total * 0.95);
  });

  it("renders differently at each depth band", () => {
    const depths: Array<"surface" | "periscope" | "deep" | "abyss"> = [
      "surface", "periscope", "deep", "abyss",
    ];
    const results = depths.map(d => {
      const state = makeState({ depth: d });
      return captureSnapshot(state, XRAY_STYLE_CONFIG.survey, 0);
    });

    // Each depth should produce a distinct buffer
    for (let i = 0; i < results.length; i++) {
      for (let j = i + 1; j < results.length; j++) {
        let diff = 0;
        for (let k = 0; k < results[i].buf.length; k++) {
          diff += Math.abs(results[i].buf[k] - results[j].buf[k]);
        }
        expect(diff).toBeGreaterThan(10);
      }
    }
  });

  it("deep/abyss view has substantial open vertical region (not crushed)", () => {
    // This is THE regression test for the green-fill-overwhelming-frame bug
    const state = makeState({ depth: "deep" });
    const result = captureSnapshot(state, XRAY_STYLE_CONFIG.survey, 0);

    // The open region (where actual tunnel/content is visible) should
    // span at least 35% of the vertical height, not a tiny sliver
    const open = findOpenRegion(result.buf, 0.03);
    expect(open.heightFrac).toBeGreaterThan(0.35);
  });

  it("abyss view also has reasonable open region", () => {
    const state = makeState({ depth: "abyss" });
    const result = captureSnapshot(state, XRAY_STYLE_CONFIG.survey, 0);
    const open = findOpenRegion(result.buf, 0.03);
    expect(open.heightFrac).toBeGreaterThan(0.25);
  });

  it("surface view has mostly dark/ambient pixels (open ocean)", () => {
    const state = makeState({ depth: "surface" });
    const result = captureSnapshot(state, XRAY_STYLE_CONFIG.survey, 0);

    // Surface has no floor/ceiling, so most pixels should be very dim
    const topStats = bandStats(result.buf, 0, 20);
    expect(topStats.mean).toBeLessThan(0.1);
  });
});

// ─── Style presets ──────────────────────────────────────────────────────────

describe("style presets", () => {
  const presets: XRayStylePreset[] = ["survey", "combat", "spectral", "pressure"];

  it("each preset produces valid distinct output", () => {
    const state = makeState({ depth: "deep" });
    const results = presets.map(p =>
      captureSnapshot(state, XRAY_STYLE_CONFIG[p], 0),
    );

    for (const r of results) {
      expect(countBrightPixels(r.buf, 0.01)).toBeGreaterThan(100);
    }

    // Different presets should produce different RGBA output
    for (let i = 0; i < results.length; i++) {
      for (let j = i + 1; j < results.length; j++) {
        let diff = 0;
        for (let k = 0; k < results[i].rgba.length; k += 4) {
          diff += Math.abs(results[i].rgba[k] - results[j].rgba[k]);
        }
        expect(diff).toBeGreaterThan(0);
      }
    }
  });

  it("combat preset uses orange tint", () => {
    const state = makeState({ depth: "deep" });
    const result = captureSnapshot(state, XRAY_STYLE_CONFIG.combat, 0);

    // Find a pixel with some brightness and check R > G
    let found = false;
    for (let i = 0; i < result.rgba.length; i += 4) {
      if (result.rgba[i] > 30 && result.rgba[i + 1] > 10) {
        // Combat tint is [255, 135, 48] — R should dominate
        expect(result.rgba[i]).toBeGreaterThan(result.rgba[i + 1]);
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
  });

  it("survey preset uses blue-green tint", () => {
    const state = makeState({ depth: "deep" });
    const result = captureSnapshot(state, XRAY_STYLE_CONFIG.survey, 0);

    let found = false;
    for (let i = 0; i < result.rgba.length; i += 4) {
      if (result.rgba[i + 1] > 30) {
        // Survey tint is [70, 235, 190] — G should dominate
        expect(result.rgba[i + 1]).toBeGreaterThanOrEqual(result.rgba[i]);
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
  });
});

// ─── bufferToRGBA ───────────────────────────────────────────────────────────

describe("bufferToRGBA", () => {
  it("maps brightness to tinted color", () => {
    const buf = new Float32Array(INT_W * INT_H);
    // Set center pixel to full brightness
    buf[60 * INT_W + 80] = 1.0;

    const style = resolveImageStyle(
      XRAY_STYLE_CONFIG.survey,
      XRAY_STYLE_CONFIG.survey.depth.deep,
      0,
    );
    const rgba = bufferToRGBA(buf, style, 0.05, 0);

    const [r, g, b, a] = sampleRGBA(rgba, 80, 60);
    expect(a).toBe(255);
    // Should be tinted, not white
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(0);
  });

  it("corruption increases noise and effects", () => {
    const buf = new Float32Array(INT_W * INT_H);
    buf.fill(0.5);

    const styleClean = resolveImageStyle(
      XRAY_STYLE_CONFIG.survey,
      XRAY_STYLE_CONFIG.survey.depth.deep,
      0,
    );
    const styleCorrupt = resolveImageStyle(
      XRAY_STYLE_CONFIG.survey,
      XRAY_STYLE_CONFIG.survey.depth.deep,
      80,
    );

    expect(styleCorrupt.noise).toBeGreaterThan(styleClean.noise);
    expect(styleCorrupt.dropout).toBeGreaterThan(styleClean.dropout);
    expect(styleCorrupt.vignette).toBeGreaterThan(styleClean.vignette);
  });
});

// ─── Analysis helpers ───────────────────────────────────────────────────────

describe("bandStats", () => {
  it("computes correct stats for a uniform band", () => {
    const buf = new Float32Array(INT_W * INT_H);
    // Fill rows 10-19 with brightness 0.5
    for (let y = 10; y < 20; y++) {
      for (let x = 0; x < INT_W; x++) {
        buf[y * INT_W + x] = 0.5;
      }
    }

    const stats = bandStats(buf, 10, 20);
    expect(stats.mean).toBeCloseTo(0.5, 2);
    expect(stats.max).toBeCloseTo(0.5, 2);
    expect(stats.nonzeroFrac).toBe(1);
  });

  it("returns zeros for empty band", () => {
    const buf = new Float32Array(INT_W * INT_H);
    const stats = bandStats(buf, 0, 10);
    expect(stats.mean).toBe(0);
    expect(stats.max).toBe(0);
    expect(stats.nonzeroFrac).toBe(0);
  });
});

describe("countBrightPixels", () => {
  it("counts pixels above threshold", () => {
    const buf = new Float32Array(100);
    buf[0] = 0.1;
    buf[1] = 0.5;
    buf[2] = 0.9;

    expect(countBrightPixels(buf, 0.05)).toBe(3);
    expect(countBrightPixels(buf, 0.3)).toBe(2);
    expect(countBrightPixels(buf, 0.8)).toBe(1);
    expect(countBrightPixels(buf, 1.0)).toBe(0);
  });
});

// ─── Visual regression: floor/ceiling balance ───────────────────────────────

describe("floor/ceiling rendering balance", () => {
  it("deep depth has visible content in the middle region", () => {
    const state = makeState({ depth: "deep" });
    const result = captureSnapshot(state, XRAY_STYLE_CONFIG.survey, 0);

    // The middle band (around horizon) should have substantial content
    const middleBand = bandStats(result.buf, 45, 75);
    expect(middleBand.nonzeroFrac).toBeGreaterThan(0.3);
    // Max brightness in the middle should be meaningful (walls, shell overlay)
    expect(middleBand.max).toBeGreaterThan(0.1);
  });

  it("periscope depth has no ceiling (top is dark)", () => {
    const state = makeState({ depth: "periscope" });
    const result = captureSnapshot(state, XRAY_STYLE_CONFIG.survey, 0);

    // Periscope has hasCeiling=false, so the very top rows should be
    // dominated by ambient or shell overlay only — relatively dim
    const topBand = bandStats(result.buf, 0, 10);
    expect(topBand.mean).toBeLessThan(0.1);
  });
});
