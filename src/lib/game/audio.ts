"use client";

import { useEffect, useRef } from "react";

import type { AudioCue, GameState } from "./types";

/** Environmental intensity factors passed from the game component */
export interface EnvironmentIntensity {
  total: number;
  crush: number;
  proximity: number;
  pursuit: number;
  tier: "calm" | "tense" | "danger" | "critical";
  nearestDist: number;
  nearestType: string;
  pursuers: number;
}

// ─── Pink noise buffer (Voss-McCartney algorithm) ──────────────────────────────

function makePinkNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const frames = ctx.sampleRate * 4;
  const buf = ctx.createBuffer(1, frames, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < frames; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616  * b5 - w * 0.0168980;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return buf;
}

// ─── Cue sounds ────────────────────────────────────────────────────────────────

// Sonar ping with two fading echoes
function playCuePing(ctx: AudioContext, out: GainNode) {
  const now = ctx.currentTime;

  function pingPulse(freq: number, delay: number, peak: number, dur: number) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0.00001, now + delay);
    g.gain.exponentialRampToValueAtTime(peak, now + delay + 0.008);
    g.gain.exponentialRampToValueAtTime(0.00001, now + delay + dur);
    osc.connect(g); g.connect(out);
    osc.start(now + delay);
    osc.stop(now + delay + dur + 0.05);
  }

  // Primary
  pingPulse(660, 0,    0.055, 0.50);
  pingPulse(330, 0.02, 0.030, 0.80);
  // Echo 1 — 320ms delay, 38% gain
  pingPulse(660, 0.32, 0.020, 0.42);
  pingPulse(330, 0.34, 0.011, 0.65);
  // Echo 2 — 650ms delay, 12% gain
  pingPulse(660, 0.65, 0.007, 0.30);
  pingPulse(330, 0.67, 0.004, 0.45);
}

// Torpedo: sub-bass thump + rising sawtooth sweep
function playCueLaunch(ctx: AudioContext, out: GainNode) {
  const now = ctx.currentTime;

  // Pressure thump
  const thump = ctx.createOscillator();
  const tg = ctx.createGain();
  thump.type = "sine";
  thump.frequency.setValueAtTime(130, now);
  thump.frequency.exponentialRampToValueAtTime(28, now + 0.22);
  tg.gain.setValueAtTime(0.00001, now);
  tg.gain.exponentialRampToValueAtTime(0.09, now + 0.007);
  tg.gain.exponentialRampToValueAtTime(0.00001, now + 0.24);
  thump.connect(tg); tg.connect(out);
  thump.start(now); thump.stop(now + 0.28);

  // Torpedo run — rising sawtooth through LP filter
  const sweep = ctx.createOscillator();
  const sf = ctx.createBiquadFilter();
  const sg = ctx.createGain();
  sweep.type = "sawtooth";
  sweep.frequency.setValueAtTime(88, now + 0.06);
  sweep.frequency.exponentialRampToValueAtTime(240, now + 0.7);
  sf.type = "lowpass";
  sf.frequency.value = 420;
  sg.gain.setValueAtTime(0.00001, now + 0.05);
  sg.gain.exponentialRampToValueAtTime(0.040, now + 0.12);
  sg.gain.exponentialRampToValueAtTime(0.00001, now + 0.78);
  sweep.connect(sf); sf.connect(sg); sg.connect(out);
  sweep.start(now + 0.05); sweep.stop(now + 0.82);
}

// Hull impact: noise burst + metallic ring + structural creak
function playCueDamage(ctx: AudioContext, out: GainNode, pink: AudioBuffer) {
  const now = ctx.currentTime;

  // Noise burst (bandpass: the thud)
  const ns = ctx.createBufferSource();
  const nf = ctx.createBiquadFilter();
  const ng = ctx.createGain();
  ns.buffer = pink;
  nf.type = "bandpass"; nf.frequency.value = 170; nf.Q.value = 0.55;
  ng.gain.setValueAtTime(0.00001, now);
  ng.gain.exponentialRampToValueAtTime(0.10, now + 0.005);
  ng.gain.exponentialRampToValueAtTime(0.00001, now + 0.32);
  ns.connect(nf); nf.connect(ng); ng.connect(out);
  ns.start(now); ns.stop(now + 0.36);

  // Metallic hull ring
  const ring = ctx.createOscillator();
  const rg = ctx.createGain();
  ring.type = "sawtooth";
  ring.frequency.value = 148;
  rg.gain.setValueAtTime(0.00001, now + 0.04);
  rg.gain.exponentialRampToValueAtTime(0.033, now + 0.06);
  rg.gain.exponentialRampToValueAtTime(0.00001, now + 1.5);
  ring.connect(rg); rg.connect(out);
  ring.start(now + 0.04); ring.stop(now + 1.55);

  // Second harmonic shimmer
  const ring2 = ctx.createOscillator();
  const rg2 = ctx.createGain();
  ring2.type = "sine";
  ring2.frequency.value = 296;
  rg2.gain.setValueAtTime(0.00001, now + 0.06);
  rg2.gain.exponentialRampToValueAtTime(0.014, now + 0.09);
  rg2.gain.exponentialRampToValueAtTime(0.00001, now + 1.1);
  ring2.connect(rg2); rg2.connect(out);
  ring2.start(now + 0.06); ring2.stop(now + 1.15);

  // Structural creak (LFO-wobbled low sine — the hull flexing)
  const creak = ctx.createOscillator();
  const creakLfo = ctx.createOscillator();
  const clf = ctx.createGain();
  const cg = ctx.createGain();
  creak.type = "sine"; creak.frequency.value = 86;
  creakLfo.type = "sine"; creakLfo.frequency.value = 4.2;
  clf.gain.value = 20; // LFO depth in Hz
  cg.gain.setValueAtTime(0.00001, now + 0.18);
  cg.gain.exponentialRampToValueAtTime(0.020, now + 0.28);
  cg.gain.exponentialRampToValueAtTime(0.00001, now + 2.1);
  creakLfo.connect(clf); clf.connect(creak.frequency);
  creak.connect(cg); cg.connect(out);
  creakLfo.start(now + 0.16); creak.start(now + 0.18);
  creak.stop(now + 2.2); creakLfo.stop(now + 2.2);
}

// Depth charge: distant boom with echoing rumble
function playCueDepthCharge(ctx: AudioContext, out: GainNode, pink: AudioBuffer) {
  const now = ctx.currentTime;

  // Low frequency impact boom
  const boom = ctx.createOscillator();
  const bg = ctx.createGain();
  boom.type = "sine";
  boom.frequency.setValueAtTime(60, now);
  boom.frequency.exponentialRampToValueAtTime(25, now + 0.8);
  bg.gain.setValueAtTime(0.00001, now);
  bg.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
  bg.gain.exponentialRampToValueAtTime(0.00001, now + 1.2);
  boom.connect(bg); bg.connect(out);
  boom.start(now); boom.stop(now + 1.3);

  // Noise burst — the splash/rumble
  const ns = ctx.createBufferSource();
  const nf = ctx.createBiquadFilter();
  const ng = ctx.createGain();
  ns.buffer = pink;
  nf.type = "lowpass"; nf.frequency.value = 200; nf.Q.value = 0.7;
  ng.gain.setValueAtTime(0.00001, now + 0.01);
  ng.gain.exponentialRampToValueAtTime(0.06, now + 0.03);
  ng.gain.exponentialRampToValueAtTime(0.00001, now + 0.9);
  ns.connect(nf); nf.connect(ng); ng.connect(out);
  ns.start(now); ns.stop(now + 1.0);

  // Echoing rumble tail
  const echo = ctx.createOscillator();
  const eg = ctx.createGain();
  echo.type = "triangle";
  echo.frequency.value = 38;
  eg.gain.setValueAtTime(0.00001, now + 0.3);
  eg.gain.exponentialRampToValueAtTime(0.025, now + 0.4);
  eg.gain.exponentialRampToValueAtTime(0.00001, now + 2.5);
  echo.connect(eg); eg.connect(out);
  echo.start(now + 0.3); echo.stop(now + 2.6);
}

// Monster: infrasonic pulse + harmonic series + low noise breath
function playCueMonster(ctx: AudioContext, out: GainNode, pink: AudioBuffer) {
  const now = ctx.currentTime;

  // Infrasonic felt-bass pulse
  const pulse = ctx.createOscillator();
  const pg = ctx.createGain();
  pulse.type = "sine"; pulse.frequency.value = 22;
  pg.gain.setValueAtTime(0.00001, now);
  pg.gain.exponentialRampToValueAtTime(0.075, now + 0.35);
  pg.gain.exponentialRampToValueAtTime(0.00001, now + 2.2);
  pulse.connect(pg); pg.connect(out);
  pulse.start(now); pulse.stop(now + 2.3);

  // Harmonic overtone series (44, 66, 88 Hz — slow reveal)
  const harmonics: [number, number, number, number][] = [
    [44, 0.04, 0.10, 0.035],
    [66, 0.02, 0.22, 0.020],
    [88, 0.02, 0.38, 0.010],
  ];
  for (const [freq, riseTime, delay, peak] of harmonics) {
    const h = ctx.createOscillator();
    const hg = ctx.createGain();
    h.type = "sine"; h.frequency.value = freq;
    hg.gain.setValueAtTime(0.00001, now + delay);
    hg.gain.exponentialRampToValueAtTime(peak, now + delay + riseTime);
    hg.gain.exponentialRampToValueAtTime(0.00001, now + delay + 1.8);
    h.connect(hg); hg.connect(out);
    h.start(now + delay); h.stop(now + delay + 1.9);
  }

  // Bio-acoustic noise breath (very low-passed)
  const breath = ctx.createBufferSource();
  const bf = ctx.createBiquadFilter();
  const bg = ctx.createGain();
  breath.buffer = pink;
  bf.type = "lowpass"; bf.frequency.value = 72;
  bg.gain.setValueAtTime(0.00001, now + 0.55);
  bg.gain.exponentialRampToValueAtTime(0.048, now + 1.0);
  bg.gain.exponentialRampToValueAtTime(0.00001, now + 1.9);
  breath.connect(bf); bf.connect(bg); bg.connect(out);
  breath.start(now + 0.5); breath.stop(now + 2.0);
}

// Kill confirmation: bright ascending four-note arpeggio
function playCueSuccess(ctx: AudioContext, out: GainNode) {
  const now = ctx.currentTime;
  const notes = [420, 560, 700, 840] as const;
  notes.forEach((freq, i) => {
    const delay = i * 0.115;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle"; osc.frequency.value = freq;
    g.gain.setValueAtTime(0.00001, now + delay);
    g.gain.exponentialRampToValueAtTime(0.048, now + delay + 0.010);
    g.gain.exponentialRampToValueAtTime(0.00001, now + delay + 0.52);
    osc.connect(g); g.connect(out);
    osc.start(now + delay); osc.stop(now + delay + 0.57);
  });
  // Warm shimmer beneath
  const shimmer = ctx.createOscillator();
  const sg = ctx.createGain();
  shimmer.type = "sine"; shimmer.frequency.value = 210;
  sg.gain.setValueAtTime(0.00001, now + 0.05);
  sg.gain.exponentialRampToValueAtTime(0.020, now + 0.15);
  sg.gain.exponentialRampToValueAtTime(0.00001, now + 0.7);
  shimmer.connect(sg); sg.connect(out);
  shimmer.start(now + 0.05); shimmer.stop(now + 0.75);
}

// Terminal keypress: sharp, short transient
function playCueTerminal(ctx: AudioContext, out: GainNode) {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = "square"; osc.frequency.value = 1760;
  g.gain.setValueAtTime(0.00001, now);
  g.gain.exponentialRampToValueAtTime(0.016, now + 0.002);
  g.gain.exponentialRampToValueAtTime(0.00001, now + 0.055);
  osc.connect(g); g.connect(out);
  osc.start(now); osc.stop(now + 0.065);
}

// ─── Shepard tone (descending ladder) ─────────────────────────────────────────
//
// N=7 sine oscillators spaced evenly across LOG_RANGE octaves.  Each
// descends at `descentRate` oct/s; when a voice hits the bottom it wraps
// silently to the top.  A Gaussian bell curve in log-frequency space controls
// each voice's amplitude, so the illusion of eternal descent holds.
//
// Overall register (bell centre) shifts downward as the sub goes deeper.
// Descent speed scales with crew stress — at high stress the ladder falls
// noticeably faster.

const SHEPARD_VOICES     = 7;
const SHEPARD_MIN_LOG2   = Math.log2(45);   // ~45 Hz floor
const SHEPARD_RANGE_OCT  = 5;               // 45 → 1440 Hz  (5 octaves)
const SHEPARD_BELL_WIDTH = 1.5;             // Gaussian σ in octaves
const SHEPARD_TICK_MS    = 80;              // update interval

interface ShephardVoice {
  osc:      OscillatorNode;
  gainNode: GainNode;
  phase0:   number;  // initial phase offset 0..SHEPARD_RANGE_OCT
}

interface ShephardSystem {
  voices:       ShephardVoice[];
  masterGain:   GainNode;
  intervalId:   ReturnType<typeof setInterval> | null;
  // Written by updateAmbientLayers, consumed by tick
  centerLog2:   number;   // bell-curve centre (log₂ Hz)
  descentRate:  number;   // octaves per second
  masterVol:    number;   // overall amplitude target
}

function buildShephardSystem(ctx: AudioContext, master: GainNode): ShephardSystem {
  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.00001;
  masterGain.connect(master);

  const voices: ShephardVoice[] = Array.from({ length: SHEPARD_VOICES }, (_, i) => {
    const osc      = ctx.createOscillator();
    const gainNode = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = Math.pow(2, SHEPARD_MIN_LOG2 + (i / SHEPARD_VOICES) * SHEPARD_RANGE_OCT);
    gainNode.gain.value = 0.00001;
    osc.connect(gainNode);
    gainNode.connect(masterGain);
    osc.start();
    return { osc, gainNode, phase0: (i / SHEPARD_VOICES) * SHEPARD_RANGE_OCT };
  });

  const sys: ShephardSystem = {
    voices,
    masterGain,
    intervalId: null,
    centerLog2:  Math.log2(250),
    descentRate: 0.05,
    masterVol:   0.00001,
  };

  // Tick: update each voice's frequency + gain from the current AudioContext clock
  sys.intervalId = setInterval(() => {
    if (ctx.state === "closed") return;
    const now     = ctx.currentTime;
    const elapsed = now; // ctx.currentTime advances continuously from 0

    for (const v of sys.voices) {
      // Position in the descending cycle, 0..SHEPARD_RANGE_OCT
      const cyclePos = (elapsed * sys.descentRate + v.phase0) % SHEPARD_RANGE_OCT;
      // Descend from top to bottom: high log2 → low log2
      const log2f = SHEPARD_MIN_LOG2 + (SHEPARD_RANGE_OCT - cyclePos);
      const freq  = Math.pow(2, log2f);

      // Bell-curve amplitude centred on sys.centerLog2
      const dist = log2f - sys.centerLog2;
      const bell = Math.exp(-(dist * dist) / (SHEPARD_BELL_WIDTH * SHEPARD_BELL_WIDTH));

      v.osc.frequency.setTargetAtTime(Math.max(20, freq), now, 0.06);
      v.gainNode.gain.setTargetAtTime(Math.max(0.00001, bell), now, 0.06);
    }

    masterGain.gain.setTargetAtTime(Math.max(0.00001, sys.masterVol), now, 0.4);
  }, SHEPARD_TICK_MS);

  return sys;
}

function stopShephardSystem(sys: ShephardSystem) {
  if (sys.intervalId !== null) {
    clearInterval(sys.intervalId);
    sys.intervalId = null;
  }
  for (const v of sys.voices) {
    try { v.osc.stop(); } catch (_) { /* already stopped */ }
  }
}

// ─── Ambient engine ────────────────────────────────────────────────────────────
//
// Six continuously-running layers, all routed through a master gain.
// Parameters are smoothed via setTargetAtTime to avoid zipper noise.
//
//  L1 deepHum      — constant low A (55 Hz), the ocean floor presence
//  L2 engine        — two detuned sawtooths shaped by player speed
//  L3 waterNoise    — pink noise through bandpass, shifts with depth
//  L4 monsterPulse  — infrasonic LFO-modulated carrier, scales with monster stage
//  L5 tensionString — triangle + vibrato, scales with crew stress
//  L6 depthThrob    — pulsing low tone, only audible at deep / abyss
//  L7 shepard       — descending Shepard ladder (depth sets register, stress sets rate)

interface AmbientLayers {
  deepOsc: OscillatorNode;       deepGain: GainNode;
  engOsc1: OscillatorNode;       engOsc2: OscillatorNode;       engGain: GainNode;
  noiseSource: AudioBufferSourceNode; noiseFilter: BiquadFilterNode; noiseGain: GainNode;
  monsterCarrier: OscillatorNode; monsterLfo: OscillatorNode; monsterLfoGain: GainNode; monsterGain: GainNode;
  tensionOsc: OscillatorNode;    tensionVibLfo: OscillatorNode; tensionVibGain: GainNode; tensionGain: GainNode;
  depthOsc: OscillatorNode;      depthPulseLfo: OscillatorNode; depthPulseGain: GainNode; depthGain: GainNode;
  shepard: ShephardSystem;
  // L8: Corruption choir — detuned triangle waves with slow beating
  choirOsc1: OscillatorNode;     choirOsc2: OscillatorNode;     choirOsc3: OscillatorNode; choirGain: GainNode;
  // L9: Abyss resonance — infrasonic pulsing
  abyssOsc: OscillatorNode;      abyssLfo: OscillatorNode;      abyssLfoGain: GainNode;   abyssGain: GainNode;
  // L10: Eldritch proximity — filtered noise that thins the soundscape
  eldritchSource: AudioBufferSourceNode; eldritchFilter: BiquadFilterNode; eldritchGain: GainNode;
}

function buildAmbientLayers(ctx: AudioContext, master: GainNode, pink: AudioBuffer): AmbientLayers {
  function mkOsc(type: OscillatorType, freq: number): OscillatorNode {
    const o = ctx.createOscillator();
    o.type = type; o.frequency.value = freq;
    return o;
  }
  function mkGain(val = 0.00001): GainNode {
    const g = ctx.createGain();
    g.gain.value = val;
    return g;
  }

  // L1: Deep ocean hum — 55 Hz (low A), always on
  const deepOsc = mkOsc("sine", 55);
  const deepGain = mkGain();
  deepOsc.connect(deepGain); deepGain.connect(master);
  deepOsc.start();

  // L2: Engine drone — two slightly-detuned sawtooths through LP filter
  const engOsc1 = mkOsc("sawtooth", 72);
  const engOsc2 = mkOsc("sawtooth", 74.6);
  const engGain = mkGain();
  const engFilter = ctx.createBiquadFilter();
  engFilter.type = "lowpass"; engFilter.frequency.value = 220; engFilter.Q.value = 1.4;
  engOsc1.connect(engFilter); engOsc2.connect(engFilter);
  engFilter.connect(engGain); engGain.connect(master);
  engOsc1.start(); engOsc2.start();

  // L3: Water column noise — pink noise bandpass, frequency drops with depth
  const noiseSource = ctx.createBufferSource();
  noiseSource.buffer = pink; noiseSource.loop = true;
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = "bandpass"; noiseFilter.frequency.value = 120; noiseFilter.Q.value = 0.5;
  const noiseGain = mkGain();
  noiseSource.connect(noiseFilter); noiseFilter.connect(noiseGain); noiseGain.connect(master);
  noiseSource.start();

  // L4: Monster infrasonic pulse — 28 Hz carrier, LFO "breathing" modulation
  const monsterCarrier = mkOsc("sine", 28);
  const monsterLfo = mkOsc("sine", 0.3);
  const monsterLfoGain = mkGain(0);
  const monsterGain = mkGain();
  monsterLfo.connect(monsterLfoGain); monsterLfoGain.connect(monsterCarrier.frequency);
  monsterCarrier.connect(monsterGain); monsterGain.connect(master);
  monsterCarrier.start(); monsterLfo.start();

  // L5: Stress tension string — triangle with vibrato, bandpass-filtered
  const tensionOsc = mkOsc("triangle", 320);
  const tensionVibLfo = mkOsc("sine", 5.5);
  const tensionVibGain = mkGain(0);
  const tensionGain = mkGain();
  const tensionFilter = ctx.createBiquadFilter();
  tensionFilter.type = "bandpass"; tensionFilter.frequency.value = 700; tensionFilter.Q.value = 2.5;
  tensionVibLfo.connect(tensionVibGain); tensionVibGain.connect(tensionOsc.frequency);
  tensionOsc.connect(tensionFilter); tensionFilter.connect(tensionGain); tensionGain.connect(master);
  tensionOsc.start(); tensionVibLfo.start();

  // L6: Depth pressure throb — 40 Hz sine, very slow LFO pitch wobble
  const depthOsc = mkOsc("sine", 40);
  const depthPulseLfo = mkOsc("sine", 0.15);
  const depthPulseGain = mkGain(0);
  const depthGain = mkGain();
  depthPulseLfo.connect(depthPulseGain); depthPulseGain.connect(depthOsc.frequency);
  depthOsc.connect(depthGain); depthGain.connect(master);
  depthOsc.start(); depthPulseLfo.start();

  // L7: Shepard descending ladder
  const shepard = buildShephardSystem(ctx, master);

  // L8: Corruption choir — three detuned triangle waves that beat against each other
  const choirOsc1 = mkOsc("triangle", 62);
  const choirOsc2 = mkOsc("triangle", 63.7);  // ~1.7 Hz beating
  const choirOsc3 = mkOsc("triangle", 65.8);  // ~2.1 Hz beating
  const choirGain = mkGain();
  const choirFilter = ctx.createBiquadFilter();
  choirFilter.type = "lowpass"; choirFilter.frequency.value = 180; choirFilter.Q.value = 1.2;
  choirOsc1.connect(choirFilter); choirOsc2.connect(choirFilter); choirOsc3.connect(choirFilter);
  choirFilter.connect(choirGain); choirGain.connect(master);
  choirOsc1.start(); choirOsc2.start(); choirOsc3.start();

  // L9: Abyss resonance — 20 Hz infrasonic pulsing, active in deep zones
  const abyssOsc = mkOsc("sine", 20);
  const abyssLfo = mkOsc("sine", 0.08);
  const abyssLfoGain = mkGain(0);
  const abyssGain = mkGain();
  abyssLfo.connect(abyssLfoGain); abyssLfoGain.connect(abyssOsc.frequency);
  abyssOsc.connect(abyssGain); abyssGain.connect(master);
  abyssOsc.start(); abyssLfo.start();

  // L10: Eldritch proximity — high-passed pink noise, eerie thinning effect
  const eldritchSource = ctx.createBufferSource();
  eldritchSource.buffer = pink; eldritchSource.loop = true;
  const eldritchFilter = ctx.createBiquadFilter();
  eldritchFilter.type = "highpass"; eldritchFilter.frequency.value = 2200; eldritchFilter.Q.value = 3.0;
  const eldritchGain = mkGain();
  eldritchSource.connect(eldritchFilter); eldritchFilter.connect(eldritchGain); eldritchGain.connect(master);
  eldritchSource.start();

  return {
    deepOsc, deepGain,
    engOsc1, engOsc2, engGain,
    noiseSource, noiseFilter, noiseGain,
    monsterCarrier, monsterLfo, monsterLfoGain, monsterGain,
    tensionOsc, tensionVibLfo, tensionVibGain, tensionGain,
    depthOsc, depthPulseLfo, depthPulseGain, depthGain,
    shepard,
    choirOsc1, choirOsc2, choirOsc3, choirGain,
    abyssOsc, abyssLfo, abyssLfoGain, abyssGain,
    eldritchSource, eldritchFilter, eldritchGain,
  };
}

const SMOOTH = 1.5; // default setTargetAtTime time-constant (seconds)

const DEFAULT_INTENSITY: EnvironmentIntensity = { total: 0, crush: 0, proximity: 0, pursuit: 0, tier: "calm", nearestDist: Infinity, nearestType: "", pursuers: 0 };

function updateAmbientLayers(layers: AmbientLayers, state: GameState, ctx: AudioContext, corruption = 0, intensity: EnvironmentIntensity = DEFAULT_INTENSITY) {
  const now = ctx.currentTime;

  // L1: Always-present deep hum
  layers.deepGain.gain.setTargetAtTime(0.015, now, SMOOTH);

  // L2: Engine — frequency and volume scale with speed
  const engParams = {
    silent:   { freq: 58,  vol: 0.007 },
    standard: { freq: 82,  vol: 0.024 },
    flank:    { freq: 118, vol: 0.050 },
  }[state.player.speed];
  layers.engOsc1.frequency.setTargetAtTime(engParams.freq, now, SMOOTH);
  layers.engOsc2.frequency.setTargetAtTime(engParams.freq * 1.034, now, SMOOTH);
  layers.engGain.gain.setTargetAtTime(engParams.vol, now, SMOOTH);

  // L3: Water noise — cutoff and volume shift with depth
  const noiseParams = {
    surface:   { vol: 0.042, freq: 320 },
    periscope: { vol: 0.030, freq: 200 },
    deep:      { vol: 0.018, freq: 100 },
    abyss:     { vol: 0.012, freq: 55  },
  }[state.player.depth];
  layers.noiseGain.gain.setTargetAtTime(noiseParams.vol, now, SMOOTH);
  layers.noiseFilter.frequency.setTargetAtTime(noiseParams.freq, now, SMOOTH);

  // L4: Monster — gain and LFO rate/depth ramp up through stages
  const monster = state.contacts.find(c => c.type === "monster" && c.alive);
  const monsterParams = (() => {
    if (!monster || monster.monsterStage === "dormant") return { vol: 0.00001, lfoDepth: 0, lfoRate: 0.3 };
    if (monster.monsterStage === "stalking")   return { vol: 0.030, lfoDepth: 5,  lfoRate: 0.22 };
    if (monster.monsterStage === "approaching") return { vol: 0.065, lfoDepth: 11, lfoRate: 0.40 };
    return                                             { vol: 0.100, lfoDepth: 18, lfoRate: 0.65 }; // striking
  })();
  layers.monsterGain.gain.setTargetAtTime(monsterParams.vol, now, SMOOTH * 0.35);
  layers.monsterLfoGain.gain.setTargetAtTime(monsterParams.lfoDepth, now, SMOOTH);
  layers.monsterLfo.frequency.setTargetAtTime(monsterParams.lfoRate, now, SMOOTH);

  // L5: Stress tension — vibrato depth and pitch rise with crew stress
  const stressNorm = Math.max(0, (state.player.stress - 25) / 75); // 0→1 over 25–100
  layers.tensionGain.gain.setTargetAtTime(stressNorm * 0.030, now, SMOOTH);
  layers.tensionVibGain.gain.setTargetAtTime(stressNorm * 18, now, SMOOTH);
  layers.tensionOsc.frequency.setTargetAtTime(280 + stressNorm * 210, now, SMOOTH);

  // L6: Depth pressure — only felt at deep / abyss
  const depthPressure = {
    surface:   { vol: 0.00001, lfoDepth: 0,  lfoRate: 0.15 },
    periscope: { vol: 0.00001, lfoDepth: 0,  lfoRate: 0.15 },
    deep:      { vol: 0.018,   lfoDepth: 5,  lfoRate: 0.15 },
    abyss:     { vol: 0.040,   lfoDepth: 13, lfoRate: 0.24 },
  }[state.player.depth];
  layers.depthGain.gain.setTargetAtTime(depthPressure.vol, now, SMOOTH);
  layers.depthPulseGain.gain.setTargetAtTime(depthPressure.lfoDepth, now, SMOOTH);
  layers.depthPulseLfo.frequency.setTargetAtTime(depthPressure.lfoRate, now, SMOOTH);

  // L7: Shepard descending ladder
  // Bell-curve centre drops as depth increases (register darkens)
  const shepardCenter = {
    surface:   Math.log2(480),
    periscope: Math.log2(300),
    deep:      Math.log2(170),
    abyss:     Math.log2(90),
  }[state.player.depth];
  // Descent speed: base 0.04 oct/s, scales up with stress to 0.14 oct/s
  const hullStress = Math.max(0, (state.player.stress - 20) / 80); // 0→1 over stress 20–100
  const shepardRate = 0.04 + hullStress * 0.10;
  // Volume: very subtle — just enough to feel it, not hear it consciously
  const shepardVol = {
    surface:   0.006,
    periscope: 0.008,
    deep:      0.010,
    abyss:     0.014,
  }[state.player.depth];

  layers.shepard.centerLog2  = shepardCenter;
  layers.shepard.descentRate = shepardRate + corruption * 0.0008; // corruption accelerates descent
  layers.shepard.masterVol   = shepardVol;

  // L8: Corruption choir — detuned triangle beating, scales with corruption
  const choirVol = corruption < 20 ? 0.00001 : Math.min(0.035, (corruption - 20) / 80 * 0.035);
  layers.choirGain.gain.setTargetAtTime(choirVol, now, SMOOTH);
  // Detune increases with corruption for more unsettling beating
  layers.choirOsc2.frequency.setTargetAtTime(63.7 + corruption * 0.02, now, SMOOTH);
  layers.choirOsc3.frequency.setTargetAtTime(65.8 + corruption * 0.04, now, SMOOTH);

  // L9: Abyss resonance — infrasonic pulsing, active at deep/abyss in later zones
  const isDeepEnough = state.player.depth === "deep" || state.player.depth === "abyss";
  const abyssVol = isDeepEnough && corruption > 30
    ? Math.min(0.045, (corruption - 30) / 70 * 0.045)
    : 0.00001;
  layers.abyssGain.gain.setTargetAtTime(abyssVol, now, SMOOTH);
  layers.abyssLfoGain.gain.setTargetAtTime(isDeepEnough ? 4 : 0, now, SMOOTH);
  layers.abyssLfo.frequency.setTargetAtTime(0.08 + corruption * 0.001, now, SMOOTH);

  // L10: Eldritch proximity — thinning noise when eldritch contacts are near
  const eldritchContact = state.contacts.find(c =>
    c.alive && (c.type === "echo-hunter" || c.type === "depth-worm" || c.type === "the-choir" || c.type === "mimic")
  );
  let eldritchVol = 0.00001;
  if (eldritchContact) {
    const dx = eldritchContact.x - state.player.x;
    const dy = eldritchContact.y - state.player.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 30) {
      eldritchVol = Math.min(0.025, (1 - dist / 30) * 0.025);
    }
  }
  layers.eldritchGain.gain.setTargetAtTime(eldritchVol, now, SMOOTH * 0.5);

  // ─── Environmental intensity modulation ───────────────────────────────────
  // Boost existing layers based on composite intensity for a visceral feel.

  // Crush depth: deepen the ocean hum, increase depth pressure throb
  if (intensity.crush > 0) {
    const crushBoost = intensity.crush;
    // Ocean hum gets darker and louder
    layers.deepOsc.frequency.setTargetAtTime(55 - crushBoost * 15, now, SMOOTH); // drop pitch
    layers.deepGain.gain.setTargetAtTime(0.015 + crushBoost * 0.025, now, SMOOTH);
    // Depth pressure throb intensifies regardless of corruption
    layers.depthGain.gain.setTargetAtTime(
      Math.max(depthPressure.vol, 0.020 + crushBoost * 0.035), now, SMOOTH
    );
    layers.depthPulseLfo.frequency.setTargetAtTime(
      Math.max(depthPressure.lfoRate, 0.15 + crushBoost * 0.2), now, SMOOTH
    );
    layers.depthPulseGain.gain.setTargetAtTime(
      Math.max(depthPressure.lfoDepth, crushBoost * 16), now, SMOOTH
    );
    // Abyss resonance responds to crush even without corruption
    if (crushBoost > 0.3) {
      layers.abyssGain.gain.setTargetAtTime(
        Math.max(abyssVol, crushBoost * 0.04), now, SMOOTH
      );
      layers.abyssLfoGain.gain.setTargetAtTime(6, now, SMOOTH);
    }
  }

  // Proximity: water noise thins, tension rises, engine feels strained
  if (intensity.proximity > 0) {
    const proxFactor = intensity.proximity;
    // Water noise gets quieter — the world goes silent as danger closes in
    layers.noiseGain.gain.setTargetAtTime(
      noiseParams.vol * (1 - proxFactor * 0.5), now, SMOOTH * 0.4
    );
    // Tension string reacts even at low stress when enemies are close
    const proxTension = Math.max(stressNorm, proxFactor * 0.7);
    layers.tensionGain.gain.setTargetAtTime(proxTension * 0.035, now, SMOOTH * 0.5);
    layers.tensionVibGain.gain.setTargetAtTime(proxTension * 22, now, SMOOTH * 0.5);
    // Shepard descent accelerates slightly
    layers.shepard.descentRate += proxFactor * 0.04;
    layers.shepard.masterVol = Math.min(0.020, shepardVol + proxFactor * 0.008);
  }

  // Pursuit: engine strain, heightened tension, faster Shepard
  if (intensity.pursuit > 0) {
    const pursuitFactor = intensity.pursuit;
    // Engine sounds more strained — detune increases
    layers.engOsc2.frequency.setTargetAtTime(
      engParams.freq * (1.034 + pursuitFactor * 0.02), now, SMOOTH
    );
    layers.engGain.gain.setTargetAtTime(
      engParams.vol * (1 + pursuitFactor * 0.4), now, SMOOTH * 0.6
    );
    // Shepard ladder: pursuit makes it feel like descending faster
    layers.shepard.descentRate += pursuitFactor * 0.06;
    // Monster pulse gets a boost from general pursuit even without a monster
    if (pursuitFactor > 0.5) {
      layers.monsterGain.gain.setTargetAtTime(
        Math.max(monsterParams.vol, pursuitFactor * 0.04), now, SMOOTH * 0.5
      );
    }
  }
}

function stopAmbientLayers(layers: AmbientLayers) {
  stopShephardSystem(layers.shepard);
  const nodes: (OscillatorNode | AudioBufferSourceNode)[] = [
    layers.deepOsc,
    layers.engOsc1, layers.engOsc2,
    layers.noiseSource,
    layers.monsterCarrier, layers.monsterLfo,
    layers.tensionOsc, layers.tensionVibLfo,
    layers.depthOsc, layers.depthPulseLfo,
    layers.choirOsc1, layers.choirOsc2, layers.choirOsc3,
    layers.abyssOsc, layers.abyssLfo,
    layers.eldritchSource,
  ];
  for (const n of nodes) {
    try { n.stop(); } catch (_) { /* already stopped */ }
  }
}

// ─── Hook ──────────────────────────────────────────────────────────────────────

export function useAudioEngine(muted: boolean, state: GameState | null, corruption = 0, intensity: EnvironmentIntensity = DEFAULT_INTENSITY) {
  const ctxRef     = useRef<AudioContext | null>(null);
  const masterRef  = useRef<GainNode | null>(null);
  const pinkRef    = useRef<AudioBuffer | null>(null);
  const ambientRef = useRef<AmbientLayers | null>(null);

  const ensureContext = async () => {
    if (muted) return null;

    if (!ctxRef.current) {
      const ctx = new window.AudioContext();
      const master = ctx.createGain();
      master.gain.value = 0.8;
      master.connect(ctx.destination);
      ctxRef.current = ctx;
      masterRef.current = master;
      pinkRef.current = makePinkNoiseBuffer(ctx);
    }

    const ctx = ctxRef.current;
    if (ctx.state === "suspended") await ctx.resume();

    // Build ambient layers lazily on first user interaction
    if (!ambientRef.current && masterRef.current && pinkRef.current) {
      ambientRef.current = buildAmbientLayers(ctx, masterRef.current, pinkRef.current);
    }

    return ctx;
  };

  const playCue = async (cue: AudioCue | null) => {
    if (!cue || muted) return;
    const ctx = await ensureContext();
    if (!ctx || !masterRef.current) return;
    const out = masterRef.current;
    const pink = pinkRef.current!;

    switch (cue) {
      case "ping":     playCuePing(ctx, out); break;
      case "launch":   playCueLaunch(ctx, out); break;
      case "damage":   playCueDamage(ctx, out, pink); break;
      case "monster":  playCueMonster(ctx, out, pink); break;
      case "success":  playCueSuccess(ctx, out); break;
      case "terminal": playCueTerminal(ctx, out); break;
      case "depth-charge": playCueDepthCharge(ctx, out, pink); break;
    }
  };

  // Ambient parameter update — runs after every render (state change = re-render = re-sync)
  useEffect(() => {
    if (!state || !ambientRef.current || !ctxRef.current) return;
    updateAmbientLayers(ambientRef.current, state, ctxRef.current, corruption, intensity);
  });

  // Mute/unmute via master gain fade
  useEffect(() => {
    if (!masterRef.current || !ctxRef.current) return;
    const now = ctxRef.current.currentTime;
    masterRef.current.gain.setTargetAtTime(muted ? 0.00001 : 0.8, now, 0.3);
  }, [muted]);

  // Clean up AudioContext on unmount
  useEffect(() => {
    return () => {
      if (ambientRef.current) {
        stopAmbientLayers(ambientRef.current);
        ambientRef.current = null;
      }
      void ctxRef.current?.close();
    };
  }, []);

  return { playCue, ensureContext };
}
