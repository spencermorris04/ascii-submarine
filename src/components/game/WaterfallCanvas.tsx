"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

import type { GameState } from "@/lib/game/types";
import {
  createWaterfallBuffer,
  generateSpectrogramRow,
  getRow,
  intensityToColor,
  pushRow,
  type WaterfallBuffer,
} from "@/lib/game/waterfall";

interface WaterfallCanvasProps {
  state: GameState;
  width: number;
  height: number;
}

/**
 * Canvas-based acoustic waterfall / spectrogram display.
 *
 * Two timing loops:
 *   1. On each game tick (state.tick changes) → generate new spectrogram row
 *   2. requestAnimationFrame → render buffer to canvas with smooth scroll
 */
export function WaterfallCanvas({ state, width, height }: WaterfallCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bufferRef = useRef<WaterfallBuffer | null>(null);
  const imageDataRef = useRef<ImageData | null>(null);
  const rafIdRef = useRef<number>(0);
  const lastTickRef = useRef<number>(-1);
  const tickTimestampRef = useRef<number>(0);

  const TICK_MS = 280; // match game tick rate for scroll interpolation
  const BUFFER_ROWS = 256;

  // Init buffer
  if (bufferRef.current === null) {
    bufferRef.current = createWaterfallBuffer(BUFFER_ROWS);
  }

  // Push new row when tick advances
  useEffect(() => {
    if (state.tick === lastTickRef.current) return;
    lastTickRef.current = state.tick;
    tickTimestampRef.current = performance.now();

    const row = generateSpectrogramRow({ state });
    pushRow(bufferRef.current!, row);
  }, [state.tick, state]);

  // Render loop
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width < 1 || height < 1) return;

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    imageDataRef.current = ctx.createImageData(width, height);

    function render() {
      if (!ctx || !bufferRef.current || !imageDataRef.current) return;

      const now = performance.now();
      const buffer = bufferRef.current;
      const imgData = imageDataRef.current;
      const data = imgData.data;
      const w = width;
      const h = height;

      // Smooth scroll: fractional offset between ticks
      const elapsed = performance.now() - tickTimestampRef.current;
      const scrollFrac = Math.min(1, elapsed / TICK_MS);

      // Player heading for centering the display
      const heading = state.player.heading;

      // Render: Y=0 is newest, Y=height is oldest
      for (let y = 0; y < h; y++) {
        // Map canvas row to buffer age with scroll offset
        const age = (y / h) * (BUFFER_ROWS * 0.6) - scrollFrac;
        const ageInt = Math.max(0, Math.floor(age));
        const ageFrac = age - ageInt;

        const row0 = getRow(buffer, ageInt);
        const row1 = ageInt + 1 < BUFFER_ROWS ? getRow(buffer, ageInt + 1) : row0;

        for (let x = 0; x < w; x++) {
          // Map X to bearing (heading-relative, center = heading)
          const bearingOffset = ((x / w) - 0.5) * 360;
          const bearing = ((heading + bearingOffset) % 360 + 360) % 360;

          // Interpolate between integer degrees
          const degLow = Math.floor(bearing) % 360;
          const degHigh = (degLow + 1) % 360;
          const degFrac = bearing - Math.floor(bearing);

          // Bilinear interpolation: between two rows and two degrees
          const v0 = row0[degLow] * (1 - degFrac) + row0[degHigh] * degFrac;
          const v1 = row1[degLow] * (1 - degFrac) + row1[degHigh] * degFrac;
          const intensity = v0 * (1 - ageFrac) + v1 * ageFrac;

          // Age dimming — older rows fade slightly
          const ageDim = 1 - (y / h) * 0.3;
          const finalIntensity = intensity * ageDim;

          const [r, g, b] = intensityToColor(finalIntensity);
          const idx = (y * w + x) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = 255;
        }
      }

      ctx.putImageData(imgData, 0, 0);

      // ── Live processing noise band at top edge ────────────────────────
      const noiseSeed = (now * 0.07) >>> 0;
      ctx.fillStyle = "rgba(0, 255, 60, 0.12)";
      for (let x = 0; x < w; x += 2) {
        const noiseVal = ((noiseSeed * (x + 1) * 2654435769) >>> 0) / 4294967296;
        if (noiseVal > 0.5) {
          ctx.fillRect(x, 0, 2, 3);
        }
      }

      // ── Contact highlight streaks on high-intensity bearings ──────────
      const newestRow = getRow(buffer, 0);
      for (let deg = 0; deg < 360; deg++) {
        if (newestRow[deg] > 0.7) {
          const relDeg2 = ((deg - heading + 540) % 360) - 180;
          const flashX = (relDeg2 / 360 + 0.5) * w;
          if (flashX >= 0 && flashX <= w) {
            ctx.fillStyle = `rgba(140, 255, 200, ${(newestRow[deg] * 0.15).toFixed(3)})`;
            ctx.fillRect(flashX - 2, 0, 5, 4);
          }
        }
      }

      // ── Ping flash ────────────────────────────────────────────────────
      if (state.pingFlash > 0) {
        const pingAlpha = (state.pingFlash / 8) * 0.3;
        ctx.fillStyle = `rgba(140, 255, 200, ${pingAlpha.toFixed(3)})`;
        ctx.fillRect(0, 0, w, 3);
      }

      // ── Overlay: bearing ticks + heading indicator ────────────────────────
      ctx.font = "10px monospace";
      ctx.textAlign = "center";

      // Bearing tick marks every 30° (pulsing alpha)
      for (let deg = 0; deg < 360; deg += 30) {
        const relDeg = ((deg - heading + 540) % 360) - 180;
        const screenX = (relDeg / 360 + 0.5) * w;
        if (screenX < 0 || screenX > w) continue;

        // Each bearing gets a unique pulse period (4-8 seconds)
        const pulsePeriod = 4000 + (deg / 360) * 4000;
        const pulse = Math.sin((now / pulsePeriod) * Math.PI * 2) * 0.5 + 0.5;
        const lineAlpha = 0.2 + pulse * 0.3;
        const labelAlpha = 0.5 + pulse * 0.4;

        ctx.fillStyle = `rgba(0, 255, 60, ${lineAlpha.toFixed(3)})`;
        ctx.fillRect(screenX, 0, 1, h);
        ctx.fillStyle = `rgba(0, 255, 60, ${labelAlpha.toFixed(3)})`;
        ctx.fillText(`${deg}°`, screenX, 12);
      }

      // Center heading indicator (breathing line width)
      const breathe = Math.sin((now / 3000) * Math.PI * 2) * 0.5 + 0.5;
      const headingLineW = 1.5 + breathe * 1.0;
      ctx.fillStyle = "rgba(0, 255, 100, 0.6)";
      ctx.fillRect(w / 2, 0, headingLineW, h);
      ctx.fillStyle = "rgba(0, 255, 100, 0.9)";
      ctx.fillText(`HDG ${Math.round(heading)}°`, w / 2, h - 4);

      // ── Depth-band color tint ─────────────────────────────────────────
      const depth = state.player.depth;
      if (depth === "deep") {
        ctx.fillStyle = "rgba(40, 80, 200, 0.06)";
        ctx.fillRect(0, 0, w, h);
      } else if (depth === "abyss") {
        ctx.fillStyle = "rgba(120, 30, 60, 0.08)";
        ctx.fillRect(0, 0, w, h);
      }

      rafIdRef.current = requestAnimationFrame(render);
    }

    rafIdRef.current = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafIdRef.current);
  }, [width, height, state.player.heading, state.player.depth, state.pingFlash]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: "100%",
        height: "100%",
        imageRendering: "pixelated",
        display: "block",
      }}
    />
  );
}
