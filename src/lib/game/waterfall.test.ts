import { describe, expect, it } from "vitest";

import { createInitialState } from "./engine";
import {
  createWaterfallBuffer,
  generateSpectrogramRow,
  getRow,
  intensityToColor,
  pushRow,
} from "./waterfall";

// ─── Ring buffer ──────────────────────────────────────────────────────────────

describe("WaterfallBuffer", () => {
  it("pushRow and getRow return correct data", () => {
    const buf = createWaterfallBuffer(4);
    const row1 = new Float32Array(360).fill(0.5);
    const row2 = new Float32Array(360).fill(0.8);
    pushRow(buf, row1);
    pushRow(buf, row2);

    // age 0 = newest = row2
    expect(getRow(buf, 0)[0]).toBeCloseTo(0.8);
    // age 1 = row1
    expect(getRow(buf, 1)[0]).toBeCloseTo(0.5);
  });

  it("wraps around correctly", () => {
    const buf = createWaterfallBuffer(3);
    for (let i = 0; i < 5; i++) {
      const row = new Float32Array(360).fill(i * 0.1);
      pushRow(buf, row);
    }
    // Newest should be 0.4 (i=4)
    expect(getRow(buf, 0)[0]).toBeCloseTo(0.4);
    // One before: 0.3
    expect(getRow(buf, 1)[0]).toBeCloseTo(0.3);
  });
});

// ─── Spectrogram row generation ───────────────────────────────────────────────

describe("generateSpectrogramRow", () => {
  it("returns a Float32Array of length 360", () => {
    const state = createInitialState(42);
    const row = generateSpectrogramRow({ state });
    expect(row).toBeInstanceOf(Float32Array);
    expect(row.length).toBe(360);
  });

  it("all values are between 0 and 1", () => {
    const state = createInitialState(42);
    const row = generateSpectrogramRow({ state });
    for (let i = 0; i < 360; i++) {
      expect(row[i]).toBeGreaterThanOrEqual(0);
      expect(row[i]).toBeLessThanOrEqual(1);
    }
  });

  it("boat contact creates a strong peak at its bearing", () => {
    const state = createInitialState(42);
    // Find a boat contact — boats are loud and always produce strong signatures
    const boat = state.contacts.find((c) => c.type === "boat" && c.alive);
    if (!boat) return;

    // Move boat closer to ensure strong signal
    boat.x = state.player.x + 20;
    boat.y = state.player.y + 20;

    const dx = boat.x - state.player.x;
    const dy = boat.y - state.player.y;
    const bearing = ((Math.atan2(dx, -dy) * 180 / Math.PI) % 360 + 360) % 360;
    const degInt = Math.round(bearing) % 360;

    const row = generateSpectrogramRow({ state });

    // Intensity at contact bearing should be higher than at 180° away
    const nearContact = row[degInt];
    const awayDeg = (degInt + 180) % 360;
    const awayFromContact = row[awayDeg];

    expect(nearContact).toBeGreaterThan(awayFromContact);
  });

  it("ping flash raises overall intensity", () => {
    const state = createInitialState(42);
    state.pingFlash = 0;
    const rowQuiet = generateSpectrogramRow({ state });

    state.pingFlash = 6;
    const rowPing = generateSpectrogramRow({ state });

    // Average intensity should be higher with ping flash
    const avgQuiet = rowQuiet.reduce((a, b) => a + b) / 360;
    const avgPing = rowPing.reduce((a, b) => a + b) / 360;
    expect(avgPing).toBeGreaterThan(avgQuiet);
  });
});

// ─── Color mapping ────────────────────────────────────────────────────────────

describe("intensityToColor", () => {
  it("returns dark at intensity 0", () => {
    const [r, g, b] = intensityToColor(0);
    expect(r).toBe(0);
    expect(g).toBe(8);
    expect(b).toBe(0);
  });

  it("returns bright at intensity 1", () => {
    const [r, g, b] = intensityToColor(1);
    expect(r).toBe(200);
    expect(g).toBe(255);
    expect(b).toBe(190);
  });

  it("returns medium values at intensity 0.5", () => {
    const [r, g, b] = intensityToColor(0.5);
    expect(r).toBe(20);
    expect(g).toBe(148);
    expect(b).toBe(30);
  });

  it("clamps out-of-range values", () => {
    const low = intensityToColor(-0.5);
    const high = intensityToColor(1.5);
    expect(low).toEqual(intensityToColor(0));
    expect(high).toEqual(intensityToColor(1));
  });
});
