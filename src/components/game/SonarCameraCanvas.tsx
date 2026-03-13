"use client";

import { useLayoutEffect, useRef } from "react";
import type { GameState } from "@/lib/game/types";
import {
  INT_W,
  INT_H,
  captureSnapshot,
  resolveImageStyle,
  hash,
  XRAY_STYLE_CONFIG,
  type XRayStylePreset,
} from "@/lib/game/sonar-camera";

// Re-export for consumers
export { XRAY_STYLE_OPTIONS, type XRayStylePreset } from "@/lib/game/sonar-camera";

// ─── Component ───────────────────────────────────────────────────────────────

interface Props {
  state: GameState;
  width: number;
  height: number;
  corruption: number;
  preset?: XRayStylePreset;
}

export function SonarCameraCanvas({ state, width, height, corruption, preset = "survey" }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef(0);
  // Use refs to hold mutable state that the RAF loop reads without
  // tearing down the effect on every game tick.
  const stateRef = useRef(state);
  const corruptionRef = useRef(corruption);
  const presetRef = useRef(preset);

  // Snapshot timing/data — persists across RAF frames
  const snapTimeRef = useRef(0);
  const snapRGBARef = useRef<Uint8ClampedArray | null>(null);
  const flashRef = useRef(0);
  const frameCountRef = useRef(0);
  const prevDepthRef = useRef(state.player.depth);
  const depthStaticRef = useRef(0);

  // Keep refs in sync with props (cheap, no effect re-run)
  stateRef.current = state;
  corruptionRef.current = corruption;
  // When preset changes, invalidate snapshot so next frame recaptures
  if (presetRef.current !== preset) {
    presetRef.current = preset;
    snapRGBARef.current = null;
    snapTimeRef.current = 0;
  }

  useLayoutEffect(() => {
    const cvs = canvasRef.current;
    if (!cvs || width < 1 || height < 1) return;
    cvs.width = width;
    cvs.height = height;
    const ctx = cvs.getContext("2d", { alpha: false });
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    const off = new OffscreenCanvas(INT_W, INT_H);
    const octx = off.getContext("2d", { alpha: false })!;
    octx.imageSmoothingEnabled = false;

    // Reset snapshot on canvas resize
    snapRGBARef.current = null;
    snapTimeRef.current = 0;

    // ── RAF render loop ──────────────────────────────────────────────────
    function render() {
      if (!ctx) return;
      const now = performance.now();
      const currentPreset = presetRef.current;
      const styleConfig = XRAY_STYLE_CONFIG[currentPreset];

      // New snapshot? Only capture at the configured interval
      if (!snapRGBARef.current || now - snapTimeRef.current >= styleConfig.snapshotMs) {
        const result = captureSnapshot(stateRef.current, styleConfig, corruptionRef.current);
        snapRGBARef.current = result.rgba;
        snapTimeRef.current = now;
        flashRef.current = 1.0;
        frameCountRef.current++;
      }

      // Detect depth transitions for heavy static
      const currentDepth = stateRef.current.player.depth;
      if (currentDepth !== prevDepthRef.current) {
        prevDepthRef.current = currentDepth;
        depthStaticRef.current = 3;
      }

      if (snapRGBARef.current) {
        const currentState = stateRef.current;
        const currentCorruption = corruptionRef.current;
        const depthStyle = styleConfig.depth[currentState.player.depth];
        const imageStyle = resolveImageStyle(styleConfig, depthStyle, currentCorruption);

        // Draw snapshot RGBA to offscreen via ImageData
        const img = new ImageData(new Uint8ClampedArray(snapRGBARef.current), INT_W, INT_H);
        octx.putImageData(img, 0, 0);

        // Inter-frame noise (increases as snapshot ages)
        const age = now - snapTimeRef.current;
        const decay = Math.min(1, age / styleConfig.snapshotMs);
        const noiseCount = Math.floor(decay * imageStyle.interFrameBrightNoise);
        const darkNoiseCount = Math.floor(decay * imageStyle.interFrameDarkNoise);
        const fn = (now * 17) >>> 0;

        octx.fillStyle = `rgba(${imageStyle.tint[0]}, ${imageStyle.tint[1]}, ${imageStyle.tint[2]}, 0.08)`;
        for (let i = 0; i < noiseCount; i++) {
          const nx = Math.floor(hash(fn + i) * INT_W);
          const ny = Math.floor(hash(fn + i + 10000) * INT_H);
          octx.fillRect(nx, ny, 1, 1);
        }
        octx.fillStyle = "rgba(0, 0, 0, 0.12)";
        for (let i = 0; i < darkNoiseCount; i++) {
          const nx = Math.floor(hash(fn + i + 20000) * INT_W);
          const ny = Math.floor(hash(fn + i + 30000) * INT_H);
          octx.fillRect(nx, ny, 1, 1);
        }

        // Scale to display canvas with horizontal sync wobble
        ctx.fillStyle = imageStyle.background;
        ctx.fillRect(0, 0, width, height);
        const scaleY = height / INT_H;
        const wobbleBase = (now * 0.001) % 1000;
        for (let row = 0; row < INT_H; row++) {
          const wobble = (hash(wobbleBase + row) - 0.5) * (1 + corruptionRef.current * 0.04);
          const dy = Math.round(row * scaleY);
          const dh = Math.ceil(scaleY);
          ctx.drawImage(off, 0, row, INT_W, 1, wobble, dy, width, dh);
        }

        // Interlace simulation — alternating scanline dimming
        const even = frameCountRef.current % 2 === 0;
        ctx.fillStyle = "rgba(0, 0, 0, 0.15)";
        for (let y = even ? 0 : 1; y < height; y += 2) {
          ctx.fillRect(0, y, width, 1);
        }

        // Exposure effect
        if (flashRef.current > 0) {
          const exposureT = Math.min(1, age / imageStyle.exposureMs);
          const exposureCurve = 1 - (1 - exposureT) * (1 - exposureT);
          const whiteAlpha = (1 - exposureCurve) * 0.92;

          if (whiteAlpha > 0.01) {
            ctx.fillStyle = `rgba(${imageStyle.exposureColor}, ${whiteAlpha.toFixed(3)})`;
            ctx.fillRect(0, 0, width, height);
          }

          if (exposureT >= 1) flashRef.current = 0;
        }

        // Center crosshair
        const cx2 = Math.round(width / 2);
        const cy2 = Math.round(height / 2);
        ctx.strokeStyle = imageStyle.crosshairColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx2 - 12, cy2); ctx.lineTo(cx2 - 4, cy2);
        ctx.moveTo(cx2 + 4, cy2); ctx.lineTo(cx2 + 12, cy2);
        ctx.moveTo(cx2, cy2 - 12); ctx.lineTo(cx2, cy2 - 4);
        ctx.moveTo(cx2, cy2 + 4); ctx.lineTo(cx2, cy2 + 12);
        ctx.stroke();

        // FOV bearing scale
        ctx.font = "bold 9px monospace";
        ctx.textAlign = "center";
        ctx.fillStyle = imageStyle.hudColor;
        const hdg = Math.round(currentState.player.heading);
        ctx.fillText(`${String((hdg - 45 + 360) % 360).padStart(3, "0")}°`, Math.round(width * 0.08), height - 6);
        ctx.fillText(`${String(hdg).padStart(3, "0")}°`, cx2, height - 6);
        ctx.fillText(`${String((hdg + 45) % 360).padStart(3, "0")}°`, Math.round(width * 0.92), height - 6);

        ctx.textAlign = "left";
        ctx.fillStyle = imageStyle.labelColor;
        ctx.fillText(styleConfig.shortLabel, 6, 11);
        ctx.fillStyle = imageStyle.hudColor;
        ctx.fillText(styleConfig.tagline.toUpperCase(), 6, height - 14);

        // Frame counter
        ctx.fillText("F" + String(frameCountRef.current).padStart(4, "0"), 6, height - 24);

        // Snapshot countdown indicator
        const countDown = Math.max(0, 1 - (now - snapTimeRef.current) / styleConfig.snapshotMs);
        if (countDown < 0.15) {
          ctx.textAlign = "center";
          ctx.fillStyle = imageStyle.labelColor;
          ctx.font = "bold 11px monospace";
          ctx.fillText("IMAGING", cx2, 14);
        }

        // Signal strength bar
        const freshness = 1 - Math.min(1, age / styleConfig.snapshotMs);
        const barHeight = height * 0.3;
        const barAlpha = 0.2 + freshness * 0.6;
        ctx.fillStyle = `rgba(80, 255, 120, ${barAlpha.toFixed(3)})`;
        ctx.fillRect(2, height - barHeight - 4, 4, barHeight);

        // Scanlines
        ctx.fillStyle = `rgba(0, 0, 0, ${imageStyle.scanlineAlpha})`;
        for (let y = 0; y < height; y += 3) {
          ctx.fillRect(0, y, width, 1);
        }

        // Low-battery extra noise
        if (currentState.player.battery < 30) {
          const bc = currentState.player.battery < 15 ? 25 : 10;
          ctx.fillStyle = `rgba(${imageStyle.tint[0]}, ${imageStyle.tint[1]}, ${imageStyle.tint[2]}, 0.08)`;
          const bs = currentState.tick * 97;
          for (let i = 0; i < bc; i++) {
            ctx.fillRect(
              Math.floor(hash(bs + i) * width),
              Math.floor(hash(bs + i + 5000) * height),
              2, 2,
            );
          }
        }

        // Depth transition static
        if (depthStaticRef.current > 0) {
          const staticSeed = (now * 31) >>> 0;
          ctx.fillStyle = "rgba(200, 200, 200, 0.25)";
          for (let i = 0; i < 60; i++) {
            const sx = Math.floor(hash(staticSeed + i) * width);
            const sy = Math.floor(hash(staticSeed + i + 7000) * height);
            const sw = 2 + Math.floor(hash(staticSeed + i + 14000) * 8);
            const sh = 1 + Math.floor(hash(staticSeed + i + 21000) * 4);
            ctx.fillRect(sx, sy, sw, sh);
          }
          depthStaticRef.current--;
        }

        // Corruption post-processing
        if (currentCorruption > 15) {
          applyCorruption(ctx, cvs!, width, height, currentCorruption, currentState.tick);
        }
      }

      rafRef.current = requestAnimationFrame(render);
    }

    rafRef.current = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafRef.current);
    // Only re-run the effect when the canvas dimensions change.
    // State/corruption/preset are read from refs inside the RAF loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: "100%",
        height: "100%",
        display: "block",
        imageRendering: "pixelated",
      }}
    />
  );
}

// ─── Corruption post-processing ─────────────────────────────────────────────

function applyCorruption(
  ctx: CanvasRenderingContext2D,
  cvs: HTMLCanvasElement,
  w: number, h: number,
  corr: number, tick: number,
) {
  if (corr > 30) {
    const tearCount = Math.floor((corr - 30) / 15);
    for (let i = 0; i < tearCount; i++) {
      const ty = Math.round(((tick * 13 + i * 47) % 1000) / 1000 * h);
      const shift = Math.round(((tick * 7 + i * 23) % 20) - 10);
      const tearH = 2 + (i % 3);
      try {
        const imgData = ctx.getImageData(0, ty, w, tearH);
        ctx.putImageData(imgData, shift, ty);
      } catch { /* OOB */ }
    }
  }
  if (corr > 60) {
    const jitter = Math.floor((corr - 60) / 10);
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.06;
    ctx.drawImage(cvs, jitter, 0);
    ctx.drawImage(cvs, -jitter, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }
  if (corr > 80) {
    const patches = Math.floor((corr - 80) / 5);
    for (let i = 0; i < patches; i++) {
      const ppx = Math.round(((tick * 31 + i * 67) % 1000) / 1000 * w);
      const ppy = Math.round(((tick * 53 + i * 89) % 1000) / 1000 * h);
      const pw = 20 + (i % 4) * 10;
      const ph = 10 + (i % 3) * 5;
      try {
        const imgData = ctx.getImageData(ppx, ppy, pw, ph);
        const dd = imgData.data;
        for (let j = 0; j < dd.length; j += 4) {
          dd[j] = 255 - dd[j];
          dd[j + 1] = 255 - dd[j + 1];
          dd[j + 2] = 255 - dd[j + 2];
        }
        ctx.putImageData(imgData, ppx, ppy);
      } catch { /* OOB */ }
    }
  }
}
