"use client";

import { useEffect, useRef } from "react";
import * as Tone from "tone";

import type { AudioCue, GameState } from "./types";
import {
  bearingToPan,
  computeDepthPressure,
  computeEngineParams,
  computeMonsterParams,
  computeShepardParams,
  computeSignatureParams,
  computeWaterNoiseParams,
  CooldownTracker,
  CreakScheduler,
  type CreakVariant,
  type CuePlayOptions,
  distanceToGain,
  DUCK_RELEASE_MS,
  extractEchoTargets,
  getActiveTorpedoDistance,
  getBatteryWarningPitch,
  getBatteryWarningRate,
  getBatteryWarningVolume,
  getCommsCrackleFilterFreq,
  getCommsCrackleIntensity,
  getCommsCrackleVolume,
  getContactSignature,
  getCuePriority,
  getDepthAcoustics,
  getDuckGain,
  getDuckHoldMs,
  getEchoDelay,
  getEchoVolume,
  getHeartbeatBpm,
  getHeartbeatVolume,
  getTorpedoTrackingFreq,
  getTorpedoTrackingPulseRate,
  getTorpedoTrackingVolume,
  MASTER_COMPRESSOR,
  MASTER_LIMITER,
  PhaseTracker,
  shouldDuck,
  SpeedTracker,
  type StingerType,
} from "./audio-engine";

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
  highTension: boolean;
  bottomSitting: boolean;
  passiveSonar: boolean;
  barnacleAttached: boolean;
  inVent: boolean;
}

// Re-export engine types for consumers
export type { CuePlayOptions, SpatialOptions } from "./audio-engine";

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

// ─── Tone.js effects bus ────────────────────────────────────────────────────────
//
// Shared effects chain for all cue sounds.  Gives everything the feel of
// propagating through water: reverb for cavernous space, ping-pong delay
// for sonar echoes, lowpass filter for depth attenuation.
//
// [Feature 5: Depth-Adaptive Acoustics] — parameters shift per depth band.

interface EffectsBus {
  reverb: Tone.Reverb;
  delay: Tone.PingPongDelay;
  lpf: Tone.Filter;
  panner: Tone.Panner;    // [Feature 1: Spatial panning]
  channel: Tone.Channel;
  duckGain: Tone.Volume;  // [Feature 4: Priority ducking]
}

let _bus: EffectsBus | null = null;
let _currentDepth: string = "periscope";

async function getEffectsBus(): Promise<EffectsBus> {
  if (_bus) return _bus;

  const reverb = new Tone.Reverb({ decay: 3.5, wet: 0.35, preDelay: 0.04 });
  await reverb.generate();
  const delay = new Tone.PingPongDelay({ delayTime: "8n", feedback: 0.2, wet: 0.15 });
  const lpf = new Tone.Filter({ frequency: 2800, type: "lowpass", rolloff: -12 });
  const panner = new Tone.Panner(0);
  const duckGain = new Tone.Volume(0);  // 0 dB = unity
  const channel = new Tone.Channel({ volume: -6 }).toDestination();

  // Chain: synth → lpf → panner → reverb → delay → duckGain → channel → destination
  lpf.connect(panner);
  panner.connect(reverb);
  reverb.connect(delay);
  delay.connect(duckGain);
  duckGain.connect(channel);

  _bus = { reverb, delay, lpf, panner, channel, duckGain };
  return _bus;
}

/**
 * [Feature 5: Depth-Adaptive Acoustics]
 * Update the effects bus parameters based on depth band.
 */
function updateEffectsBusForDepth(depth: string) {
  if (!_bus || depth === _currentDepth) return;
  _currentDepth = depth;

  const acoustics = getDepthAcoustics(depth as import("./types").DepthBand);

  // Smoothly transition effects parameters
  _bus.lpf.frequency.rampTo(acoustics.lpfCutoff, 2);
  _bus.reverb.decay = acoustics.reverbDecay;
  _bus.reverb.wet.rampTo(acoustics.reverbWet, 2);
  _bus.delay.wet.rampTo(acoustics.delayWet, 2);
  _bus.delay.feedback.rampTo(acoustics.delayFeedback, 2);
}

function disposeBus() {
  if (!_bus) return;
  _bus.reverb.dispose();
  _bus.delay.dispose();
  _bus.lpf.dispose();
  _bus.panner.dispose();
  _bus.duckGain.dispose();
  _bus.channel.dispose();
  _bus = null;
}

// ─── Ducking system ─────────────────────────────────────────────────────────────
// [Feature 4: Priority & Ducking]

let _duckTimer: ReturnType<typeof setTimeout> | null = null;

function applyDuck(priority: import("./audio-engine").CuePriority) {
  if (!shouldDuck(priority) || !_bus) return;

  const duckDb = 20 * Math.log10(getDuckGain(priority)); // convert gain to dB
  _bus.duckGain.volume.rampTo(duckDb, 0.05); // fast duck

  // Clear any pending release
  if (_duckTimer) clearTimeout(_duckTimer);

  // Schedule release
  const holdMs = getDuckHoldMs(priority);
  _duckTimer = setTimeout(() => {
    if (_bus) {
      _bus.duckGain.volume.rampTo(0, DUCK_RELEASE_MS / 1000);
    }
    _duckTimer = null;
  }, holdMs);
}

// ─── Cue sounds (Tone.js synthesis) ─────────────────────────────────────────────
//
// Each cue creates short-lived Tone.js synths routed through the shared effects
// bus.  FM synthesis gives metallic / underwater timbres impossible with bare
// oscillators.  All synths auto-dispose after their envelope finishes.

// Helper: fire-and-forget synth that disposes itself
function fireOnce(
  synth: Tone.Synth | Tone.FMSynth | Tone.AMSynth | Tone.MembraneSynth | Tone.MonoSynth,
  note: string | number,
  duration: string | number,
  time?: number,
  velocity?: number,
) {
  synth.triggerAttackRelease(note, duration, time, velocity);
  const dur = typeof duration === "number" ? duration : Tone.Time(duration).toSeconds();
  const t = typeof time === "number" ? time : Tone.now();
  setTimeout(() => { try { synth.dispose(); } catch { /* ok */ } }, (t - Tone.now() + dur + 4) * 1000);
}

function fireNoise(
  synth: Tone.NoiseSynth,
  duration: string | number,
  time?: number,
) {
  synth.triggerAttackRelease(duration, time);
  const dur = typeof duration === "number" ? duration : Tone.Time(duration).toSeconds();
  const t = typeof time === "number" ? time : Tone.now();
  setTimeout(() => { try { synth.dispose(); } catch { /* ok */ } }, (t - Tone.now() + dur + 4) * 1000);
}

// Sonar ping: FM synth with glassy harmonics + delayed echo via effects bus
async function playCuePing() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const ping = new Tone.FMSynth({
    harmonicity: 3, modulationIndex: 4,
    oscillator: { type: "sine" },
    envelope: { attack: 0.005, decay: 0.4, sustain: 0, release: 0.6 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.002, decay: 0.3, sustain: 0, release: 0.4 },
    volume: -14,
  }).connect(bus.lpf);
  fireOnce(ping, "E5", 0.5, now);

  const sub = new Tone.Synth({
    oscillator: { type: "sine" },
    envelope: { attack: 0.01, decay: 0.6, sustain: 0, release: 0.8 },
    volume: -20,
  }).connect(bus.lpf);
  fireOnce(sub, "E4", 0.8, now + 0.02);
}

// Torpedo launch: membrane thump + rising FM sweep
async function playCueLaunch() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const thump = new Tone.MembraneSynth({
    pitchDecay: 0.15, octaves: 3, envelope: { attack: 0.002, decay: 0.25, sustain: 0, release: 0.2 },
    volume: -10,
  }).connect(bus.lpf);
  fireOnce(thump, "C2", 0.25, now);

  const sweep = new Tone.FMSynth({
    harmonicity: 2.5, modulationIndex: 8,
    oscillator: { type: "sawtooth4" },
    envelope: { attack: 0.06, decay: 0.5, sustain: 0.1, release: 0.2 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.08, decay: 0.4, sustain: 0.05, release: 0.15 },
    volume: -18,
  }).connect(bus.lpf);
  sweep.triggerAttackRelease("F2", 0.7, now + 0.05);
  sweep.frequency.exponentialRampTo("Bb3", 0.6, now + 0.1);
  setTimeout(() => { try { sweep.dispose(); } catch { /* ok */ } }, 5000);
}

// Hull damage: metallic impact via MetalSynth + noise burst + FM creak
async function playCueDamage() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const impact = new Tone.MetalSynth({
    envelope: { attack: 0.001, decay: 1.2, release: 0.8 },
    harmonicity: 3.1, modulationIndex: 16, resonance: 2800, octaves: 1.5,
    volume: -12,
  }).connect(bus.lpf);
  impact.frequency.value = 140;
  impact.triggerAttackRelease("8n", now);
  setTimeout(() => { try { impact.dispose(); } catch { /* ok */ } }, 5000);

  const burst = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.003, decay: 0.25, sustain: 0, release: 0.15 },
    volume: -14,
  }).connect(bus.lpf);
  fireNoise(burst, 0.3, now);

  const creak = new Tone.FMSynth({
    harmonicity: 1.5, modulationIndex: 3,
    oscillator: { type: "sine" },
    envelope: { attack: 0.15, decay: 1.5, sustain: 0, release: 0.8 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.2, decay: 1.0, sustain: 0.1, release: 0.5 },
    volume: -22,
  }).connect(bus.lpf);
  fireOnce(creak, "D2", 1.8, now + 0.18);
}

// Depth charge: distant underwater boom
async function playCueDepthCharge() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const boom = new Tone.MembraneSynth({
    pitchDecay: 0.5, octaves: 4,
    envelope: { attack: 0.005, decay: 0.8, sustain: 0, release: 1.0 },
    volume: -8,
  }).connect(bus.lpf);
  fireOnce(boom, "E1", 1.0, now);

  const rumble = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.01, decay: 0.7, sustain: 0.1, release: 0.5 },
    volume: -12,
  }).connect(bus.lpf);
  fireNoise(rumble, 0.9, now + 0.01);

  const tail = new Tone.FMSynth({
    harmonicity: 0.5, modulationIndex: 2,
    oscillator: { type: "triangle" },
    envelope: { attack: 0.2, decay: 2.0, sustain: 0, release: 0.5 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.3, decay: 1.5, sustain: 0, release: 0.3 },
    volume: -20,
  }).connect(bus.lpf);
  fireOnce(tail, "B1", 2.2, now + 0.3);
}

// Monster: infrasonic FM pulse + dissonant harmonics + noise breath
async function playCueMonster() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const pulse = new Tone.FMSynth({
    harmonicity: 0.5, modulationIndex: 6,
    oscillator: { type: "sine" },
    envelope: { attack: 0.3, decay: 1.5, sustain: 0.1, release: 0.8 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.4, decay: 1.0, sustain: 0.2, release: 0.6 },
    volume: -10,
  }).connect(bus.lpf);
  fireOnce(pulse, 22, 2.2, now);

  const shimmer = new Tone.AMSynth({
    harmonicity: 2.7,
    oscillator: { type: "sine" },
    envelope: { attack: 0.15, decay: 1.6, sustain: 0, release: 0.6 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.2, decay: 1.2, sustain: 0.1, release: 0.4 },
    volume: -22,
  }).connect(bus.lpf);
  fireOnce(shimmer, "F#1", 1.8, now + 0.1);

  const breath = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.5, decay: 1.2, sustain: 0.1, release: 0.4 },
    volume: -18,
  }).connect(bus.lpf);
  fireNoise(breath, 1.5, now + 0.5);
}

// Kill confirmation: ascending FM arpeggio
async function playCueSuccess() {
  const bus = await getEffectsBus();
  const now = Tone.now();
  const notes = ["A4", "C#5", "E5", "A5"] as const;

  for (let i = 0; i < notes.length; i++) {
    const synth = new Tone.FMSynth({
      harmonicity: 2, modulationIndex: 1.5,
      oscillator: { type: "triangle" },
      envelope: { attack: 0.005, decay: 0.35, sustain: 0.05, release: 0.3 },
      modulation: { type: "sine" },
      modulationEnvelope: { attack: 0.01, decay: 0.2, sustain: 0, release: 0.2 },
      volume: -16,
    }).connect(bus.lpf);
    fireOnce(synth, notes[i], 0.4, now + i * 0.115);
  }

  const pad = new Tone.Synth({
    oscillator: { type: "sine" },
    envelope: { attack: 0.08, decay: 0.5, sustain: 0, release: 0.4 },
    volume: -24,
  }).connect(bus.lpf);
  fireOnce(pad, "A3", 0.7, now + 0.05);
}

// Terminal keypress: sharp transient click
async function playCueTerminal() {
  const bus = await getEffectsBus();
  const synth = new Tone.MetalSynth({
    envelope: { attack: 0.001, decay: 0.04, release: 0.01 },
    harmonicity: 5, modulationIndex: 20, resonance: 4000, octaves: 0.5,
    volume: -28,
  }).connect(bus.lpf);
  synth.frequency.value = 1800;
  synth.triggerAttackRelease("32n", Tone.now());
  setTimeout(() => { try { synth.dispose(); } catch { /* ok */ } }, 2000);
}

// Explosion: deep underwater detonation
async function playCueExplosion() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const det = new Tone.MembraneSynth({
    pitchDecay: 0.3, octaves: 5,
    envelope: { attack: 0.002, decay: 0.6, sustain: 0.05, release: 0.8 },
    volume: -6,
  }).connect(bus.lpf);
  fireOnce(det, "C1", 0.8, now);

  const debris = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.01, decay: 0.4, sustain: 0.05, release: 0.2 },
    volume: -10,
  }).connect(bus.lpf);
  fireNoise(debris, 0.5, now + 0.02);

  const wave = new Tone.FMSynth({
    harmonicity: 0.5, modulationIndex: 4,
    oscillator: { type: "sine" },
    envelope: { attack: 0.04, decay: 1.5, sustain: 0, release: 0.8 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.05, decay: 1.0, sustain: 0, release: 0.5 },
    volume: -12,
  }).connect(bus.lpf);
  fireOnce(wave, "E1", 2.0, now + 0.05);

  const tail = new Tone.Synth({
    oscillator: { type: "triangle" },
    envelope: { attack: 0.1, decay: 1.8, sustain: 0, release: 0.5 },
    volume: -20,
  }).connect(bus.lpf);
  fireOnce(tail, "B0", 2.0, now + 0.15);
}

// Proximity alert: urgent double-chirp
async function playCueProximityAlert() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  for (let i = 0; i < 2; i++) {
    const chirp = new Tone.FMSynth({
      harmonicity: 3, modulationIndex: 2,
      oscillator: { type: "sine" },
      envelope: { attack: 0.003, decay: 0.08 + i * 0.03, sustain: 0, release: 0.05 },
      modulation: { type: "sine" },
      modulationEnvelope: { attack: 0.002, decay: 0.06, sustain: 0, release: 0.04 },
      volume: -14,
    }).connect(bus.lpf);
    fireOnce(chirp, i === 0 ? "A5" : "C#6", 0.12 + i * 0.03, now + i * 0.15);
  }

  const body = new Tone.Synth({
    oscillator: { type: "sine" },
    envelope: { attack: 0.01, decay: 0.2, sustain: 0, release: 0.1 },
    volume: -24,
  }).connect(bus.lpf);
  fireOnce(body, "A3", 0.25, now);
}

// Contact new: soft sonar blip
async function playCueContactNew() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const blip = new Tone.FMSynth({
    harmonicity: 4, modulationIndex: 1,
    oscillator: { type: "sine" },
    envelope: { attack: 0.002, decay: 0.08, sustain: 0, release: 0.05 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.002, decay: 0.05, sustain: 0, release: 0.03 },
    volume: -18,
  }).connect(bus.lpf);
  fireOnce(blip, "D6", 0.1, now);

  const echo = new Tone.Synth({
    oscillator: { type: "sine" },
    envelope: { attack: 0.005, decay: 0.12, sustain: 0, release: 0.08 },
    volume: -26,
  }).connect(bus.lpf);
  fireOnce(echo, "D5", 0.15, now + 0.04);
}

// Hull scrape: MetalSynth grinding + noise + FM groan
async function playCueHullScrape() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const grind = new Tone.MetalSynth({
    envelope: { attack: 0.01, decay: 0.5, release: 0.3 },
    harmonicity: 2.4, modulationIndex: 12, resonance: 1200, octaves: 2,
    volume: -14,
  }).connect(bus.lpf);
  grind.frequency.value = 200;
  grind.triggerAttackRelease(0.6, now);
  setTimeout(() => { try { grind.dispose(); } catch { /* ok */ } }, 4000);

  const scrape = new Tone.NoiseSynth({
    noise: { type: "pink" },
    envelope: { attack: 0.02, decay: 0.35, sustain: 0.1, release: 0.15 },
    volume: -14,
  }).connect(bus.lpf);
  fireNoise(scrape, 0.5, now);

  const groan = new Tone.FMSynth({
    harmonicity: 1.3, modulationIndex: 2,
    oscillator: { type: "sine" },
    envelope: { attack: 0.05, decay: 0.6, sustain: 0, release: 0.3 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.08, decay: 0.4, sustain: 0, release: 0.2 },
    volume: -22,
  }).connect(bus.lpf);
  fireOnce(groan, "C2", 0.8, now + 0.05);
}

// Ballast: rushing water noise + membrane thud + hiss
async function playCueBallast() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const rush = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.06, decay: 0.8, sustain: 0.2, release: 0.4 },
    volume: -10,
  }).connect(bus.lpf);
  fireNoise(rush, 1.2, now);

  const thud = new Tone.MembraneSynth({
    pitchDecay: 0.1, octaves: 2,
    envelope: { attack: 0.002, decay: 0.2, sustain: 0, release: 0.15 },
    volume: -14,
  }).connect(bus.lpf);
  fireOnce(thud, "F1", 0.25, now + 0.02);

  const hiss = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.03, decay: 0.4, sustain: 0.05, release: 0.2 },
    volume: -22,
  }).connect(bus.lpf);
  fireNoise(hiss, 0.5, now + 0.05);
}

// Warning klaxon: FM square-ish pulses
async function playCueWarning() {
  const bus = await getEffectsBus();
  const now = Tone.now();
  const pattern: [string, number][] = [["C5", 0], ["E5", 0.20], ["C5", 0.40]];

  for (const [note, delay] of pattern) {
    const klax = new Tone.FMSynth({
      harmonicity: 1, modulationIndex: 5,
      oscillator: { type: "square4" },
      envelope: { attack: 0.005, decay: 0.12, sustain: 0.02, release: 0.05 },
      modulation: { type: "sine" },
      modulationEnvelope: { attack: 0.005, decay: 0.08, sustain: 0, release: 0.04 },
      volume: -16,
    }).connect(bus.lpf);
    fireOnce(klax, note, 0.15, now + delay);
  }
}

// Torpedo incoming: descending FM whine + noise whoosh + alert ping
async function playCueTorpedoIncoming() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const whine = new Tone.FMSynth({
    harmonicity: 3, modulationIndex: 6,
    oscillator: { type: "sawtooth4" },
    envelope: { attack: 0.04, decay: 0.6, sustain: 0.05, release: 0.2 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.05, decay: 0.5, sustain: 0.1, release: 0.15 },
    volume: -14,
  }).connect(bus.lpf);
  whine.triggerAttackRelease("D5", 0.8, now);
  whine.frequency.exponentialRampTo("D3", 0.6, now + 0.1);
  setTimeout(() => { try { whine.dispose(); } catch { /* ok */ } }, 5000);

  const whoosh = new Tone.NoiseSynth({
    noise: { type: "pink" },
    envelope: { attack: 0.05, decay: 0.3, sustain: 0.1, release: 0.2 },
    volume: -14,
  }).connect(bus.lpf);
  fireNoise(whoosh, 0.5, now + 0.1);

  const alert = new Tone.FMSynth({
    harmonicity: 4, modulationIndex: 1,
    oscillator: { type: "sine" },
    envelope: { attack: 0.002, decay: 0.06, sustain: 0, release: 0.03 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.002, decay: 0.04, sustain: 0, release: 0.02 },
    volume: -16,
  }).connect(bus.lpf);
  fireOnce(alert, "A6", 0.07, now);
}

// Emergency blow: violent ballast dump
async function playCueEmergencyBlow() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const rush = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.02, decay: 1.2, sustain: 0.3, release: 0.6 },
    volume: -6,
  }).connect(bus.lpf);
  fireNoise(rush, 2.0, now);

  const rise = new Tone.FMSynth({
    harmonicity: 2, modulationIndex: 6,
    oscillator: { type: "sawtooth4" },
    envelope: { attack: 0.1, decay: 1.5, sustain: 0.2, release: 0.4 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.15, decay: 1.0, sustain: 0.1, release: 0.3 },
    volume: -12,
  }).connect(bus.lpf);
  rise.triggerAttackRelease("C2", 2.0, now);
  rise.frequency.exponentialRampTo("C4", 1.5, now + 0.2);
  setTimeout(() => { try { rise.dispose(); } catch { /* ok */ } }, 6000);

  const thump = new Tone.MembraneSynth({
    pitchDecay: 0.2, octaves: 3,
    envelope: { attack: 0.002, decay: 0.4, sustain: 0, release: 0.3 },
    volume: -8,
  }).connect(bus.lpf);
  fireOnce(thump, "D1", 0.5, now + 0.05);
}

// Knuckle turn: sharp cavitation burst
async function playCueKnuckle() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const cav = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.001, decay: 0.15, sustain: 0, release: 0.1 },
    volume: -10,
  }).connect(bus.lpf);
  fireNoise(cav, 0.2, now);

  const snap = new Tone.MetalSynth({
    envelope: { attack: 0.001, decay: 0.3, release: 0.15 },
    harmonicity: 4, modulationIndex: 14, resonance: 2000, octaves: 1,
    volume: -14,
  }).connect(bus.lpf);
  snap.frequency.value = 400;
  snap.triggerAttackRelease("16n", now + 0.02);
  setTimeout(() => { try { snap.dispose(); } catch { /* ok */ } }, 3000);

  const turb = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.05, decay: 0.6, sustain: 0.1, release: 0.3 },
    volume: -16,
  }).connect(bus.lpf);
  fireNoise(turb, 0.8, now + 0.05);
}

// Barnacle attach: wet organic squelch
async function playCueBarnacle() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const squelch = new Tone.FMSynth({
    harmonicity: 5, modulationIndex: 12,
    oscillator: { type: "sine" },
    envelope: { attack: 0.002, decay: 0.2, sustain: 0, release: 0.1 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.003, decay: 0.15, sustain: 0, release: 0.08 },
    volume: -14,
  }).connect(bus.lpf);
  fireOnce(squelch, "G3", 0.25, now);

  const crackle = new Tone.NoiseSynth({
    noise: { type: "pink" },
    envelope: { attack: 0.01, decay: 0.3, sustain: 0.05, release: 0.15 },
    volume: -18,
  }).connect(bus.lpf);
  fireNoise(crackle, 0.4, now + 0.05);
}

// Sonobuoy deployment: splash + sonar chirp
async function playCueSonobuoy() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const splash = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.005, decay: 0.12, sustain: 0, release: 0.08 },
    volume: -16,
  }).connect(bus.lpf);
  fireNoise(splash, 0.15, now);

  const chirp = new Tone.FMSynth({
    harmonicity: 3, modulationIndex: 2,
    oscillator: { type: "sine" },
    envelope: { attack: 0.003, decay: 0.1, sustain: 0, release: 0.06 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.003, decay: 0.08, sustain: 0, release: 0.05 },
    volume: -18,
  }).connect(bus.lpf);
  chirp.triggerAttackRelease("C6", 0.12, now + 0.15);
  chirp.frequency.exponentialRampTo("G6", 0.08, now + 0.17);
  setTimeout(() => { try { chirp.dispose(); } catch { /* ok */ } }, 3000);
}

// Collapse: deep rumbling cave-in
async function playCueCollapse() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const impact = new Tone.MembraneSynth({
    pitchDecay: 0.4, octaves: 4,
    envelope: { attack: 0.003, decay: 1.0, sustain: 0.1, release: 0.8 },
    volume: -6,
  }).connect(bus.lpf);
  fireOnce(impact, "D1", 1.2, now);

  const debris = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.05, decay: 1.5, sustain: 0.2, release: 0.6 },
    volume: -8,
  }).connect(bus.lpf);
  fireNoise(debris, 2.0, now + 0.1);

  const rumble = new Tone.FMSynth({
    harmonicity: 0.5, modulationIndex: 3,
    oscillator: { type: "sine" },
    envelope: { attack: 0.2, decay: 2.0, sustain: 0.1, release: 0.6 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.3, decay: 1.5, sustain: 0.1, release: 0.4 },
    volume: -14,
  }).connect(bus.lpf);
  fireOnce(rumble, "A0", 2.5, now + 0.2);
}

// Leviathan: massive infrasonic presence
async function playCueLeviathan() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const pulse = new Tone.FMSynth({
    harmonicity: 0.25, modulationIndex: 8,
    oscillator: { type: "sine" },
    envelope: { attack: 0.5, decay: 2.5, sustain: 0.2, release: 1.2 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.6, decay: 2.0, sustain: 0.3, release: 0.8 },
    volume: -6,
  }).connect(bus.lpf);
  fireOnce(pulse, 18, 3.5, now);

  const dread = new Tone.AMSynth({
    harmonicity: Math.SQRT2,
    oscillator: { type: "sine" },
    envelope: { attack: 0.3, decay: 2.0, sustain: 0.1, release: 0.8 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.4, decay: 1.5, sustain: 0.1, release: 0.6 },
    volume: -16,
  }).connect(bus.lpf);
  fireOnce(dread, "Eb1", 2.5, now + 0.2);

  const wave = new Tone.MembraneSynth({
    pitchDecay: 0.8, octaves: 3,
    envelope: { attack: 0.01, decay: 1.5, sustain: 0.05, release: 1.0 },
    volume: -10,
  }).connect(bus.lpf);
  fireOnce(wave, "B0", 2.0, now + 0.8);

  const breath = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.8, decay: 2.0, sustain: 0.15, release: 0.6 },
    volume: -14,
  }).connect(bus.lpf);
  fireNoise(breath, 3.0, now + 0.3);
}

// Noisemaker torpedo: electronic whirr + static burst
async function playCueNoisemaker() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  const thump = new Tone.MembraneSynth({
    pitchDecay: 0.1, octaves: 2,
    envelope: { attack: 0.002, decay: 0.2, sustain: 0, release: 0.15 },
    volume: -14,
  }).connect(bus.lpf);
  fireOnce(thump, "E2", 0.2, now);

  const warble = new Tone.FMSynth({
    harmonicity: 5, modulationIndex: 10,
    oscillator: { type: "square4" },
    envelope: { attack: 0.03, decay: 0.4, sustain: 0.1, release: 0.2 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.05, decay: 0.3, sustain: 0.05, release: 0.15 },
    volume: -18,
  }).connect(bus.lpf);
  warble.triggerAttackRelease("A3", 0.6, now + 0.1);
  warble.frequency.linearRampTo("E4", 0.3, now + 0.15);
  setTimeout(() => { try { warble.dispose(); } catch { /* ok */ } }, 4000);

  const burst = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.08, decay: 0.5, sustain: 0.15, release: 0.3 },
    volume: -12,
  }).connect(bus.lpf);
  fireNoise(burst, 0.8, now + 0.3);
}

// ─── [Feature 7: Sonar Return Echoes] ──────────────────────────────────────────
// After a ping, play delayed blips for each contact, panned to their bearing.

async function playSonarReturnEchoes(state: GameState) {
  const bus = await getEffectsBus();
  const targets = extractEchoTargets(state);
  const now = Tone.now();

  for (const target of targets) {
    const delay = getEchoDelay(target.distance);
    const vol = getEchoVolume(target.distance);
    if (vol < 0.05) continue;

    const pan = bearingToPan(state.player.heading, target.bearing);
    const volDb = -18 + 20 * Math.log10(Math.max(0.01, vol));

    // Vary the blip pitch based on contact type for differentiation
    const pitchMap: Record<string, string> = {
      "submarine": "B5", "destroyer": "G5", "boat": "A5",
      "echo-hunter": "Eb5", "mimic": "C5", "depth-worm": "F4",
      "the-choir": "Ab4", "leviathan": "D4",
    };
    const note = pitchMap[target.type] ?? "C6";

    // Create a panned echo blip
    const blipPanner = new Tone.Panner(pan);
    blipPanner.connect(bus.lpf);

    const blip = new Tone.FMSynth({
      harmonicity: 3, modulationIndex: 1.5,
      oscillator: { type: "sine" },
      envelope: { attack: 0.002, decay: 0.06, sustain: 0, release: 0.04 },
      modulation: { type: "sine" },
      modulationEnvelope: { attack: 0.002, decay: 0.04, sustain: 0, release: 0.03 },
      volume: volDb,
    }).connect(blipPanner);

    fireOnce(blip, note, 0.08, now + delay);
    setTimeout(() => { try { blipPanner.dispose(); } catch { /* ok */ } }, (delay + 3) * 1000);
  }
}

// ─── [Feature 8: Hull Creak Sounds] ────────────────────────────────────────────

async function playCreak(variant: CreakVariant) {
  const bus = await getEffectsBus();
  const now = Tone.now();

  switch (variant) {
    case "groan": {
      const groan = new Tone.FMSynth({
        harmonicity: 1.2, modulationIndex: 2.5,
        oscillator: { type: "sine" },
        envelope: { attack: 0.2, decay: 1.8, sustain: 0, release: 0.6 },
        modulation: { type: "sine" },
        modulationEnvelope: { attack: 0.25, decay: 1.2, sustain: 0.05, release: 0.4 },
        volume: -26,
      }).connect(bus.lpf);
      fireOnce(groan, "Bb1", 2.2, now);
      break;
    }
    case "ping-stress": {
      const ping = new Tone.MetalSynth({
        envelope: { attack: 0.001, decay: 0.8, release: 0.4 },
        harmonicity: 2, modulationIndex: 8, resonance: 1600, octaves: 1,
        volume: -28,
      }).connect(bus.lpf);
      ping.frequency.value = 180;
      ping.triggerAttackRelease("4n", now);
      setTimeout(() => { try { ping.dispose(); } catch { /* ok */ } }, 4000);
      break;
    }
    case "rivet-pop": {
      const pop = new Tone.MetalSynth({
        envelope: { attack: 0.001, decay: 0.06, release: 0.03 },
        harmonicity: 6, modulationIndex: 18, resonance: 3200, octaves: 0.8,
        volume: -22,
      }).connect(bus.lpf);
      pop.frequency.value = 600;
      pop.triggerAttackRelease("32n", now);
      setTimeout(() => { try { pop.dispose(); } catch { /* ok */ } }, 2000);

      // Small echo after the pop
      const echo = new Tone.NoiseSynth({
        noise: { type: "brown" },
        envelope: { attack: 0.005, decay: 0.1, sustain: 0, release: 0.08 },
        volume: -30,
      }).connect(bus.lpf);
      fireNoise(echo, 0.12, now + 0.05);
      break;
    }
    case "plate-flex": {
      const flex = new Tone.FMSynth({
        harmonicity: 0.7, modulationIndex: 4,
        oscillator: { type: "sine" },
        envelope: { attack: 0.08, decay: 1.2, sustain: 0, release: 0.5 },
        modulation: { type: "sine" },
        modulationEnvelope: { attack: 0.1, decay: 0.8, sustain: 0.05, release: 0.3 },
        volume: -24,
      }).connect(bus.lpf);
      fireOnce(flex, "E2", 1.5, now);

      const noise = new Tone.NoiseSynth({
        noise: { type: "pink" },
        envelope: { attack: 0.02, decay: 0.2, sustain: 0, release: 0.1 },
        volume: -30,
      }).connect(bus.lpf);
      fireNoise(noise, 0.25, now + 0.1);
      break;
    }
  }
}

// ─── [Feature 9: Phase Transition Stingers] ────────────────────────────────────

async function playStinger(stinger: StingerType) {
  if (!stinger) return;
  const bus = await getEffectsBus();
  const now = Tone.now();

  switch (stinger) {
    case "mission-start": {
      // Low brass-like ascending phrase: determination
      const notes = ["D3", "F3", "A3", "D4"] as const;
      for (let i = 0; i < notes.length; i++) {
        const synth = new Tone.FMSynth({
          harmonicity: 1.5, modulationIndex: 2,
          oscillator: { type: "sawtooth4" },
          envelope: { attack: 0.04, decay: 0.5, sustain: 0.1, release: 0.3 },
          modulation: { type: "sine" },
          modulationEnvelope: { attack: 0.05, decay: 0.3, sustain: 0, release: 0.2 },
          volume: -18,
        }).connect(bus.lpf);
        fireOnce(synth, notes[i], 0.5, now + i * 0.2);
      }
      // Low drone underneath
      const drone = new Tone.Synth({
        oscillator: { type: "triangle" },
        envelope: { attack: 0.1, decay: 1.5, sustain: 0, release: 0.5 },
        volume: -24,
      }).connect(bus.lpf);
      fireOnce(drone, "D2", 1.8, now);
      break;
    }

    case "extraction-available": {
      // Two ascending chimes: hope/urgency
      const chime1 = new Tone.FMSynth({
        harmonicity: 4, modulationIndex: 1,
        oscillator: { type: "sine" },
        envelope: { attack: 0.003, decay: 0.3, sustain: 0.05, release: 0.2 },
        modulation: { type: "sine" },
        modulationEnvelope: { attack: 0.003, decay: 0.2, sustain: 0, release: 0.15 },
        volume: -16,
      }).connect(bus.lpf);
      fireOnce(chime1, "E5", 0.35, now);

      const chime2 = new Tone.FMSynth({
        harmonicity: 4, modulationIndex: 1,
        oscillator: { type: "sine" },
        envelope: { attack: 0.003, decay: 0.4, sustain: 0.05, release: 0.3 },
        modulation: { type: "sine" },
        modulationEnvelope: { attack: 0.003, decay: 0.25, sustain: 0, release: 0.2 },
        volume: -14,
      }).connect(bus.lpf);
      fireOnce(chime2, "B5", 0.45, now + 0.25);
      break;
    }

    case "mission-success": {
      // Major arpeggio with warm pad: triumph
      const notes = ["E4", "G#4", "B4", "E5", "G#5"] as const;
      for (let i = 0; i < notes.length; i++) {
        const synth = new Tone.FMSynth({
          harmonicity: 2, modulationIndex: 1,
          oscillator: { type: "triangle" },
          envelope: { attack: 0.005, decay: 0.4, sustain: 0.08, release: 0.4 },
          modulation: { type: "sine" },
          modulationEnvelope: { attack: 0.01, decay: 0.25, sustain: 0, release: 0.2 },
          volume: -14,
        }).connect(bus.lpf);
        fireOnce(synth, notes[i], 0.5, now + i * 0.15);
      }
      // Warm resolution pad
      const pad = new Tone.Synth({
        oscillator: { type: "sine" },
        envelope: { attack: 0.15, decay: 2.0, sustain: 0, release: 0.8 },
        volume: -20,
      }).connect(bus.lpf);
      fireOnce(pad, "E3", 2.5, now + 0.1);
      break;
    }

    case "mission-failure": {
      // Descending minor phrase: defeat
      const notes = ["D4", "Bb3", "G3", "D3"] as const;
      for (let i = 0; i < notes.length; i++) {
        const synth = new Tone.FMSynth({
          harmonicity: 1.5, modulationIndex: 3,
          oscillator: { type: "sine" },
          envelope: { attack: 0.02, decay: 0.6, sustain: 0, release: 0.5 },
          modulation: { type: "sine" },
          modulationEnvelope: { attack: 0.03, decay: 0.4, sustain: 0, release: 0.3 },
          volume: -16,
        }).connect(bus.lpf);
        fireOnce(synth, notes[i], 0.6, now + i * 0.25);
      }
      // Low rumble
      const rumble = new Tone.MembraneSynth({
        pitchDecay: 0.5, octaves: 2,
        envelope: { attack: 0.1, decay: 2.0, sustain: 0, release: 0.8 },
        volume: -14,
      }).connect(bus.lpf);
      fireOnce(rumble, "D1", 2.5, now + 0.5);
      break;
    }

    case "consumed": {
      // Eldritch death: dissonant cluster + reverse-feeling swell + silence
      const clusterNotes = ["C3", "Db3", "Gb3", "B3"] as const;
      for (let i = 0; i < clusterNotes.length; i++) {
        const synth = new Tone.FMSynth({
          harmonicity: Math.SQRT2, modulationIndex: 8,
          oscillator: { type: "sine" },
          envelope: { attack: 0.3, decay: 2.0, sustain: 0.1, release: 1.0 },
          modulation: { type: "sine" },
          modulationEnvelope: { attack: 0.4, decay: 1.5, sustain: 0.1, release: 0.8 },
          volume: -12,
        }).connect(bus.lpf);
        fireOnce(synth, clusterNotes[i], 3.0, now + i * 0.08);
      }
      // Infrasonic swell
      const swell = new Tone.FMSynth({
        harmonicity: 0.25, modulationIndex: 6,
        oscillator: { type: "sine" },
        envelope: { attack: 1.0, decay: 2.0, sustain: 0.2, release: 1.5 },
        modulation: { type: "sine" },
        modulationEnvelope: { attack: 1.2, decay: 1.5, sustain: 0.3, release: 1.0 },
        volume: -8,
      }).connect(bus.lpf);
      fireOnce(swell, 20, 4.0, now);
      // Noise breath
      const breath = new Tone.NoiseSynth({
        noise: { type: "brown" },
        envelope: { attack: 0.8, decay: 2.5, sustain: 0.1, release: 1.0 },
        volume: -14,
      }).connect(bus.lpf);
      fireNoise(breath, 4.0, now + 0.2);
      break;
    }
  }
}

// ─── [Feature 12: Speed Transition Sounds] ────────────────────────────────────

async function playSpeedTransition(transition: import("./audio-engine").SpeedTransition) {
  if (!transition) return;
  const bus = await getEffectsBus();
  const now = Tone.now();

  switch (transition) {
    case "throttle-up": {
      // Rising engine whine + mechanical clunk
      const whine = new Tone.FMSynth({
        harmonicity: 2, modulationIndex: 3,
        oscillator: { type: "sawtooth4" },
        envelope: { attack: 0.08, decay: 0.4, sustain: 0.05, release: 0.2 },
        modulation: { type: "sine" },
        modulationEnvelope: { attack: 0.1, decay: 0.3, sustain: 0, release: 0.15 },
        volume: -20,
      }).connect(bus.lpf);
      whine.triggerAttackRelease("G2", 0.5, now);
      whine.frequency.exponentialRampTo("D3", 0.4, now + 0.05);
      setTimeout(() => { try { whine.dispose(); } catch { /* ok */ } }, 4000);

      const clunk = new Tone.MembraneSynth({
        pitchDecay: 0.08, octaves: 2,
        envelope: { attack: 0.001, decay: 0.12, sustain: 0, release: 0.08 },
        volume: -22,
      }).connect(bus.lpf);
      fireOnce(clunk, "A1", 0.15, now);
      break;
    }
    case "throttle-down": {
      // Descending engine sigh + hiss of deceleration
      const sigh = new Tone.FMSynth({
        harmonicity: 1.5, modulationIndex: 2,
        oscillator: { type: "sawtooth4" },
        envelope: { attack: 0.02, decay: 0.5, sustain: 0, release: 0.3 },
        modulation: { type: "sine" },
        modulationEnvelope: { attack: 0.03, decay: 0.4, sustain: 0, release: 0.2 },
        volume: -22,
      }).connect(bus.lpf);
      sigh.triggerAttackRelease("D3", 0.6, now);
      sigh.frequency.exponentialRampTo("G1", 0.5, now + 0.05);
      setTimeout(() => { try { sigh.dispose(); } catch { /* ok */ } }, 4000);

      const hiss = new Tone.NoiseSynth({
        noise: { type: "pink" },
        envelope: { attack: 0.01, decay: 0.3, sustain: 0, release: 0.2 },
        volume: -26,
      }).connect(bus.lpf);
      fireNoise(hiss, 0.35, now + 0.05);
      break;
    }
    case "cavitation": {
      // Violent bubble burst — white noise blast + metallic ring + membrane thump
      const burst = new Tone.NoiseSynth({
        noise: { type: "white" },
        envelope: { attack: 0.002, decay: 0.2, sustain: 0.05, release: 0.15 },
        volume: -12,
      }).connect(bus.lpf);
      fireNoise(burst, 0.3, now);

      const ring = new Tone.MetalSynth({
        envelope: { attack: 0.001, decay: 0.4, release: 0.2 },
        harmonicity: 3, modulationIndex: 10, resonance: 1800, octaves: 1.5,
        volume: -18,
      }).connect(bus.lpf);
      ring.frequency.value = 300;
      ring.triggerAttackRelease("8n", now + 0.02);
      setTimeout(() => { try { ring.dispose(); } catch { /* ok */ } }, 3000);

      const thump = new Tone.MembraneSynth({
        pitchDecay: 0.12, octaves: 3,
        envelope: { attack: 0.002, decay: 0.2, sustain: 0, release: 0.15 },
        volume: -14,
      }).connect(bus.lpf);
      fireOnce(thump, "C2", 0.25, now);
      break;
    }
  }
}

// ─── [Feature 14: Underwater Comms Crackle] ───────────────────────────────────

async function playCommsCrackle(depth: import("./types").DepthBand, corruption: number) {
  const intensity = getCommsCrackleIntensity(depth, corruption);
  if (intensity < 0.02) return; // too faint to bother

  const bus = await getEffectsBus();
  const now = Tone.now();
  const vol = getCommsCrackleVolume(intensity);
  const filterFreq = getCommsCrackleFilterFreq(intensity);
  const volDb = -18 + 20 * Math.log10(Math.max(0.01, vol / 0.035));

  // Short filtered noise burst simulating radio static
  const crackleFilter = new Tone.Filter({
    frequency: filterFreq, type: "bandpass", Q: 2.5,
  });
  crackleFilter.connect(bus.lpf);

  const crackle = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: {
      attack: 0.001,
      decay: 0.04 + intensity * 0.06,
      sustain: 0,
      release: 0.02 + intensity * 0.03,
    },
    volume: volDb,
  }).connect(crackleFilter);

  fireNoise(crackle, 0.06 + intensity * 0.08, now);
  setTimeout(() => { try { crackleFilter.dispose(); } catch { /* ok */ } }, 2000);
}

// ─── Shepard tone (descending ladder) ─────────────────────────────────────────

const SHEPARD_VOICES     = 7;
const SHEPARD_MIN_LOG2   = Math.log2(45);
const SHEPARD_RANGE_OCT  = 5;
const SHEPARD_BELL_WIDTH = 1.5;
const SHEPARD_TICK_MS    = 80;

interface ShephardVoice {
  osc:      OscillatorNode;
  gainNode: GainNode;
  phase0:   number;
}

interface ShephardSystem {
  voices:       ShephardVoice[];
  masterGain:   GainNode;
  intervalId:   ReturnType<typeof setInterval> | null;
  centerLog2:   number;
  descentRate:  number;
  masterVol:    number;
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
    voices, masterGain, intervalId: null,
    centerLog2: Math.log2(250), descentRate: 0.05, masterVol: 0.00001,
  };

  sys.intervalId = setInterval(() => {
    if (ctx.state === "closed") return;
    const now = ctx.currentTime;
    for (const v of sys.voices) {
      const cyclePos = (now * sys.descentRate + v.phase0) % SHEPARD_RANGE_OCT;
      const log2f = SHEPARD_MIN_LOG2 + (SHEPARD_RANGE_OCT - cyclePos);
      const freq  = Math.pow(2, log2f);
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
  if (sys.intervalId !== null) { clearInterval(sys.intervalId); sys.intervalId = null; }
  for (const v of sys.voices) { try { v.osc.stop(); } catch { /* ok */ } }
}

// ─── [Feature 6: Heartbeat Layer] ──────────────────────────────────────────────

interface HeartbeatLayer {
  osc: OscillatorNode;
  gain: GainNode;
  lfo: OscillatorNode;       // LFO creates the "lub-dub" pattern
  lfoGain: GainNode;
  intervalId: ReturnType<typeof setInterval> | null;
  currentBpm: number;
  currentVol: number;
}

function buildHeartbeatLayer(ctx: AudioContext, master: GainNode): HeartbeatLayer {
  const osc = ctx.createOscillator();
  osc.type = "sine";
  osc.frequency.value = 45; // deep thump

  const lfo = ctx.createOscillator();
  lfo.type = "sine";
  lfo.frequency.value = 1; // 60 BPM default

  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 0;

  const gain = ctx.createGain();
  gain.gain.value = 0.00001;

  // The LFO modulates the gain to create the heartbeat pulse
  lfo.connect(lfoGain);
  lfoGain.connect(gain.gain);
  osc.connect(gain);
  gain.connect(master);

  osc.start();
  lfo.start();

  // Secondary "dub" layer — slightly higher pitch, delayed by LFO phase
  // We achieve the "lub-dub" pattern by using a higher LFO harmonic
  const sys: HeartbeatLayer = {
    osc, gain, lfo, lfoGain, intervalId: null,
    currentBpm: 60, currentVol: 0,
  };

  return sys;
}

function updateHeartbeat(layer: HeartbeatLayer, ctx: AudioContext, hull: number, stress: number) {
  const now = ctx.currentTime;
  const bpm = getHeartbeatBpm(hull, stress);
  const vol = getHeartbeatVolume(hull, stress);

  // Update LFO frequency to match BPM (beats per second)
  const bps = bpm / 60;
  layer.lfo.frequency.setTargetAtTime(bps, now, 0.5);

  // LFO modulation depth scales with volume
  layer.lfoGain.gain.setTargetAtTime(vol * 0.8, now, 0.5);

  // Master volume
  layer.gain.gain.setTargetAtTime(Math.max(0.00001, vol), now, 0.8);

  // Pitch drops slightly at very low hull for a "fading" effect
  const pitchShift = hull < 25 ? 45 - (1 - hull / 25) * 10 : 45;
  layer.osc.frequency.setTargetAtTime(pitchShift, now, 0.5);

  layer.currentBpm = bpm;
  layer.currentVol = vol;
}

function stopHeartbeat(layer: HeartbeatLayer) {
  if (layer.intervalId) { clearInterval(layer.intervalId); layer.intervalId = null; }
  try { layer.osc.stop(); } catch { /* ok */ }
  try { layer.lfo.stop(); } catch { /* ok */ }
}

// ─── Ambient engine ────────────────────────────────────────────────────────────

interface AmbientLayers {
  deepOsc: OscillatorNode;       deepGain: GainNode;
  engOsc1: OscillatorNode;       engOsc2: OscillatorNode;       engGain: GainNode;
  noiseSource: AudioBufferSourceNode; noiseFilter: BiquadFilterNode; noiseGain: GainNode;
  monsterCarrier: OscillatorNode; monsterLfo: OscillatorNode; monsterLfoGain: GainNode; monsterGain: GainNode;
  tensionOsc: OscillatorNode;    tensionVibLfo: OscillatorNode; tensionVibGain: GainNode; tensionGain: GainNode;
  depthOsc: OscillatorNode;      depthPulseLfo: OscillatorNode; depthPulseGain: GainNode; depthGain: GainNode;
  shepard: ShephardSystem;
  choirOsc1: OscillatorNode;     choirOsc2: OscillatorNode;     choirOsc3: OscillatorNode; choirGain: GainNode;
  abyssOsc: OscillatorNode;      abyssLfo: OscillatorNode;      abyssLfoGain: GainNode;   abyssGain: GainNode;
  eldritchSource: AudioBufferSourceNode; eldritchFilter: BiquadFilterNode; eldritchGain: GainNode;
  // [Feature 6: Heartbeat]
  heartbeat: HeartbeatLayer;
  // [Feature 10: Battery Warning]
  batteryOsc: OscillatorNode; batteryLfo: OscillatorNode; batteryLfoGain: GainNode; batteryGain: GainNode;
  // [Feature 11: Contact Signatures]
  sigOsc: OscillatorNode; sigLfo: OscillatorNode; sigLfoGain: GainNode; sigGain: GainNode;
  // [Feature 13: Torpedo Tracking Tone]
  torpOsc: OscillatorNode; torpLfo: OscillatorNode; torpLfoGain: GainNode; torpGain: GainNode;
}

function buildAmbientLayers(ctx: AudioContext, master: GainNode, pink: AudioBuffer): AmbientLayers {
  function mkOsc(type: OscillatorType, freq: number): OscillatorNode {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; return o;
  }
  function mkGain(val = 0.00001): GainNode {
    const g = ctx.createGain(); g.gain.value = val; return g;
  }

  // L1: Deep ocean hum
  const deepOsc = mkOsc("sine", 55);
  const deepGain = mkGain();
  deepOsc.connect(deepGain); deepGain.connect(master);
  deepOsc.start();

  // L2: Engine drone
  const engOsc1 = mkOsc("sawtooth", 72);
  const engOsc2 = mkOsc("sawtooth", 74.6);
  const engGain = mkGain();
  const engFilter = ctx.createBiquadFilter();
  engFilter.type = "lowpass"; engFilter.frequency.value = 220; engFilter.Q.value = 1.4;
  engOsc1.connect(engFilter); engOsc2.connect(engFilter);
  engFilter.connect(engGain); engGain.connect(master);
  engOsc1.start(); engOsc2.start();

  // L3: Water column noise
  const noiseSource = ctx.createBufferSource();
  noiseSource.buffer = pink; noiseSource.loop = true;
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = "bandpass"; noiseFilter.frequency.value = 120; noiseFilter.Q.value = 0.5;
  const noiseGain = mkGain();
  noiseSource.connect(noiseFilter); noiseFilter.connect(noiseGain); noiseGain.connect(master);
  noiseSource.start();

  // L4: Monster infrasonic pulse
  const monsterCarrier = mkOsc("sine", 28);
  const monsterLfo = mkOsc("sine", 0.3);
  const monsterLfoGain = mkGain(0);
  const monsterGain = mkGain();
  monsterLfo.connect(monsterLfoGain); monsterLfoGain.connect(monsterCarrier.frequency);
  monsterCarrier.connect(monsterGain); monsterGain.connect(master);
  monsterCarrier.start(); monsterLfo.start();

  // L5: Stress tension string
  const tensionOsc = mkOsc("triangle", 320);
  const tensionVibLfo = mkOsc("sine", 5.5);
  const tensionVibGain = mkGain(0);
  const tensionGain = mkGain();
  const tensionFilter = ctx.createBiquadFilter();
  tensionFilter.type = "bandpass"; tensionFilter.frequency.value = 700; tensionFilter.Q.value = 2.5;
  tensionVibLfo.connect(tensionVibGain); tensionVibGain.connect(tensionOsc.frequency);
  tensionOsc.connect(tensionFilter); tensionFilter.connect(tensionGain); tensionGain.connect(master);
  tensionOsc.start(); tensionVibLfo.start();

  // L6: Depth pressure throb
  const depthOsc = mkOsc("sine", 40);
  const depthPulseLfo = mkOsc("sine", 0.15);
  const depthPulseGain = mkGain(0);
  const depthGain = mkGain();
  depthPulseLfo.connect(depthPulseGain); depthPulseGain.connect(depthOsc.frequency);
  depthOsc.connect(depthGain); depthGain.connect(master);
  depthOsc.start(); depthPulseLfo.start();

  // L7: Shepard descending ladder
  const shepard = buildShephardSystem(ctx, master);

  // L8: Corruption choir
  const choirOsc1 = mkOsc("triangle", 62);
  const choirOsc2 = mkOsc("triangle", 63.7);
  const choirOsc3 = mkOsc("triangle", 65.8);
  const choirGain = mkGain();
  const choirFilter = ctx.createBiquadFilter();
  choirFilter.type = "lowpass"; choirFilter.frequency.value = 180; choirFilter.Q.value = 1.2;
  choirOsc1.connect(choirFilter); choirOsc2.connect(choirFilter); choirOsc3.connect(choirFilter);
  choirFilter.connect(choirGain); choirGain.connect(master);
  choirOsc1.start(); choirOsc2.start(); choirOsc3.start();

  // L9: Abyss resonance
  const abyssOsc = mkOsc("sine", 20);
  const abyssLfo = mkOsc("sine", 0.08);
  const abyssLfoGain = mkGain(0);
  const abyssGain = mkGain();
  abyssLfo.connect(abyssLfoGain); abyssLfoGain.connect(abyssOsc.frequency);
  abyssOsc.connect(abyssGain); abyssGain.connect(master);
  abyssOsc.start(); abyssLfo.start();

  // L10: Eldritch proximity
  const eldritchSource = ctx.createBufferSource();
  eldritchSource.buffer = pink; eldritchSource.loop = true;
  const eldritchFilter = ctx.createBiquadFilter();
  eldritchFilter.type = "highpass"; eldritchFilter.frequency.value = 2200; eldritchFilter.Q.value = 3.0;
  const eldritchGain = mkGain();
  eldritchSource.connect(eldritchFilter); eldritchFilter.connect(eldritchGain); eldritchGain.connect(master);
  eldritchSource.start();

  // L11: Heartbeat [Feature 6]
  const heartbeat = buildHeartbeatLayer(ctx, master);

  // L12: Battery drain warning [Feature 10]
  const batteryOsc = mkOsc("sine", 220);
  const batteryLfo = mkOsc("sine", 1);
  const batteryLfoGain = mkGain(0);
  const batteryGain = mkGain();
  batteryLfo.connect(batteryLfoGain); batteryLfoGain.connect(batteryGain.gain);
  batteryOsc.connect(batteryGain); batteryGain.connect(master);
  batteryOsc.start(); batteryLfo.start();

  // L13: Contact classification signature [Feature 11]
  const sigOsc = mkOsc("sine", 95);
  const sigLfo = mkOsc("sine", 3);
  const sigLfoGain = mkGain(0);
  const sigGain = mkGain();
  sigLfo.connect(sigLfoGain); sigLfoGain.connect(sigGain.gain);
  sigOsc.connect(sigGain); sigGain.connect(master);
  sigOsc.start(); sigLfo.start();

  // L14: Torpedo tracking tone [Feature 13]
  const torpOsc = mkOsc("sine", 440);
  const torpLfo = mkOsc("sine", 2);
  const torpLfoGain = mkGain(0);
  const torpGain = mkGain();
  torpLfo.connect(torpLfoGain); torpLfoGain.connect(torpGain.gain);
  torpOsc.connect(torpGain); torpGain.connect(master);
  torpOsc.start(); torpLfo.start();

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
    heartbeat,
    batteryOsc, batteryLfo, batteryLfoGain, batteryGain,
    sigOsc, sigLfo, sigLfoGain, sigGain,
    torpOsc, torpLfo, torpLfoGain, torpGain,
  };
}

const SMOOTH = 1.5;

const DEFAULT_INTENSITY: EnvironmentIntensity = {
  total: 0, crush: 0, proximity: 0, pursuit: 0, tier: "calm",
  nearestDist: Infinity, nearestType: "", pursuers: 0,
  highTension: false, bottomSitting: false, passiveSonar: false,
  barnacleAttached: false, inVent: false,
};

function updateAmbientLayers(
  layers: AmbientLayers,
  state: GameState,
  ctx: AudioContext,
  corruption = 0,
  intensity: EnvironmentIntensity = DEFAULT_INTENSITY,
) {
  const now = ctx.currentTime;

  // L1: Always-present deep hum
  layers.deepGain.gain.setTargetAtTime(0.015, now, SMOOTH);

  // L2: Engine — using extracted pure function
  const engParams = computeEngineParams(state.player.speed);
  layers.engOsc1.frequency.setTargetAtTime(engParams.freq, now, SMOOTH);
  layers.engOsc2.frequency.setTargetAtTime(engParams.freq * 1.034, now, SMOOTH);
  layers.engGain.gain.setTargetAtTime(engParams.vol, now, SMOOTH);

  // L3: Water noise — using extracted pure function
  const noiseParams = computeWaterNoiseParams(state.player.depth);
  layers.noiseGain.gain.setTargetAtTime(noiseParams.vol, now, SMOOTH);
  layers.noiseFilter.frequency.setTargetAtTime(noiseParams.freq, now, SMOOTH);

  // L4: Monster — using extracted pure function
  const monsterParams = computeMonsterParams(state.contacts);
  layers.monsterGain.gain.setTargetAtTime(monsterParams.vol, now, SMOOTH * 0.35);
  layers.monsterLfoGain.gain.setTargetAtTime(monsterParams.lfoDepth, now, SMOOTH);
  layers.monsterLfo.frequency.setTargetAtTime(monsterParams.lfoRate, now, SMOOTH);

  // L5: Stress tension
  const stressNorm = Math.max(0, (state.player.stress - 25) / 75);
  layers.tensionGain.gain.setTargetAtTime(stressNorm * 0.030, now, SMOOTH);
  layers.tensionVibGain.gain.setTargetAtTime(stressNorm * 18, now, SMOOTH);
  layers.tensionOsc.frequency.setTargetAtTime(280 + stressNorm * 210, now, SMOOTH);

  // L6: Depth pressure — using extracted pure function
  const depthPressure = computeDepthPressure(state.player.depth);
  layers.depthGain.gain.setTargetAtTime(depthPressure.vol, now, SMOOTH);
  layers.depthPulseGain.gain.setTargetAtTime(depthPressure.lfoDepth, now, SMOOTH);
  layers.depthPulseLfo.frequency.setTargetAtTime(depthPressure.lfoRate, now, SMOOTH);

  // L7: Shepard — using extracted pure function
  const shepardP = computeShepardParams(state.player.depth, state.player.stress, corruption);
  layers.shepard.centerLog2  = shepardP.centerLog2;
  layers.shepard.descentRate = shepardP.descentRate;
  layers.shepard.masterVol   = shepardP.masterVol;

  // L8: Corruption choir
  const choirVol = corruption < 20 ? 0.00001 : Math.min(0.035, (corruption - 20) / 80 * 0.035);
  layers.choirGain.gain.setTargetAtTime(choirVol, now, SMOOTH);
  layers.choirOsc2.frequency.setTargetAtTime(63.7 + corruption * 0.02, now, SMOOTH);
  layers.choirOsc3.frequency.setTargetAtTime(65.8 + corruption * 0.04, now, SMOOTH);

  // L9: Abyss resonance
  const isDeepEnough = state.player.depth === "deep" || state.player.depth === "abyss";
  const abyssVol = isDeepEnough && corruption > 30
    ? Math.min(0.045, (corruption - 30) / 70 * 0.045)
    : 0.00001;
  layers.abyssGain.gain.setTargetAtTime(abyssVol, now, SMOOTH);
  layers.abyssLfoGain.gain.setTargetAtTime(isDeepEnough ? 4 : 0, now, SMOOTH);
  layers.abyssLfo.frequency.setTargetAtTime(0.08 + corruption * 0.001, now, SMOOTH);

  // High tension boosts
  if (intensity.highTension) {
    layers.tensionGain.gain.setTargetAtTime(Math.max(stressNorm, 0.6) * 0.040, now, SMOOTH * 0.3);
    layers.tensionVibGain.gain.setTargetAtTime(Math.max(stressNorm, 0.6) * 25, now, SMOOTH * 0.3);
    layers.shepard.descentRate += 0.08;
    layers.shepard.masterVol = Math.max(layers.shepard.masterVol, 0.016);
    layers.engGain.gain.setTargetAtTime(Math.max(engParams.vol, 0.040), now, SMOOTH * 0.4);
  }

  // Bottom sitting: near silence
  if (intensity.bottomSitting) {
    layers.engGain.gain.setTargetAtTime(0.002, now, SMOOTH * 0.5);
    layers.noiseGain.gain.setTargetAtTime(noiseParams.vol * 0.3, now, SMOOTH);
  }

  // Passive sonar: listening mode
  if (intensity.passiveSonar) {
    layers.engGain.gain.setTargetAtTime(engParams.vol * 0.5, now, SMOOTH);
    layers.noiseGain.gain.setTargetAtTime(noiseParams.vol * 1.3, now, SMOOTH);
  }

  // Barnacle attached
  if (intensity.barnacleAttached) {
    layers.noiseFilter.frequency.setTargetAtTime(Math.max(noiseParams.freq, 400), now, SMOOTH);
    layers.noiseGain.gain.setTargetAtTime(noiseParams.vol * 1.5, now, SMOOTH * 0.5);
  }

  // In thermal vent
  if (intensity.inVent) {
    layers.noiseFilter.frequency.setTargetAtTime(Math.max(noiseParams.freq, 500), now, SMOOTH * 0.5);
    layers.noiseGain.gain.setTargetAtTime(noiseParams.vol * 1.8, now, SMOOTH * 0.5);
    layers.deepOsc.frequency.setTargetAtTime(48, now, SMOOTH);
    layers.deepGain.gain.setTargetAtTime(0.022, now, SMOOTH);
  }

  // L10: Eldritch proximity
  const eldritchContact = state.contacts.find(c =>
    c.alive && (c.type === "echo-hunter" || c.type === "depth-worm" || c.type === "the-choir" || c.type === "mimic")
  );
  let eldritchVol = 0.00001;
  if (eldritchContact) {
    const dx = eldritchContact.x - state.player.x;
    const dy = eldritchContact.y - state.player.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 30) { eldritchVol = Math.min(0.025, (1 - dist / 30) * 0.025); }
  }
  layers.eldritchGain.gain.setTargetAtTime(eldritchVol, now, SMOOTH * 0.5);

  // Environmental intensity modulation
  if (intensity.crush > 0) {
    const crushBoost = intensity.crush;
    layers.deepOsc.frequency.setTargetAtTime(55 - crushBoost * 15, now, SMOOTH);
    layers.deepGain.gain.setTargetAtTime(0.015 + crushBoost * 0.025, now, SMOOTH);
    layers.depthGain.gain.setTargetAtTime(
      Math.max(depthPressure.vol, 0.020 + crushBoost * 0.035), now, SMOOTH
    );
    layers.depthPulseLfo.frequency.setTargetAtTime(
      Math.max(depthPressure.lfoRate, 0.15 + crushBoost * 0.2), now, SMOOTH
    );
    layers.depthPulseGain.gain.setTargetAtTime(
      Math.max(depthPressure.lfoDepth, crushBoost * 16), now, SMOOTH
    );
    if (crushBoost > 0.3) {
      layers.abyssGain.gain.setTargetAtTime(Math.max(abyssVol, crushBoost * 0.04), now, SMOOTH);
      layers.abyssLfoGain.gain.setTargetAtTime(6, now, SMOOTH);
    }
  }

  if (intensity.proximity > 0) {
    const proxFactor = intensity.proximity;
    layers.noiseGain.gain.setTargetAtTime(noiseParams.vol * (1 - proxFactor * 0.5), now, SMOOTH * 0.4);
    const proxTension = Math.max(stressNorm, proxFactor * 0.7);
    layers.tensionGain.gain.setTargetAtTime(proxTension * 0.035, now, SMOOTH * 0.5);
    layers.tensionVibGain.gain.setTargetAtTime(proxTension * 22, now, SMOOTH * 0.5);
    layers.shepard.descentRate += proxFactor * 0.04;
    layers.shepard.masterVol = Math.min(0.020, shepardP.masterVol + proxFactor * 0.008);
  }

  if (intensity.pursuit > 0) {
    const pursuitFactor = intensity.pursuit;
    layers.engOsc2.frequency.setTargetAtTime(engParams.freq * (1.034 + pursuitFactor * 0.02), now, SMOOTH);
    layers.engGain.gain.setTargetAtTime(engParams.vol * (1 + pursuitFactor * 0.4), now, SMOOTH * 0.6);
    layers.shepard.descentRate += pursuitFactor * 0.06;
    if (pursuitFactor > 0.5) {
      layers.monsterGain.gain.setTargetAtTime(Math.max(monsterParams.vol, pursuitFactor * 0.04), now, SMOOTH * 0.5);
    }
  }

  // L11: Heartbeat [Feature 6]
  updateHeartbeat(layers.heartbeat, ctx, state.player.hull, state.player.stress);

  // L12: Battery drain warning [Feature 10]
  const battRate = getBatteryWarningRate(state.player.battery);
  const battVol = getBatteryWarningVolume(state.player.battery);
  const battPitch = getBatteryWarningPitch(state.player.battery);
  layers.batteryOsc.frequency.setTargetAtTime(battPitch, now, 0.3);
  layers.batteryLfo.frequency.setTargetAtTime(battRate, now, 0.3);
  layers.batteryLfoGain.gain.setTargetAtTime(battVol * 0.8, now, 0.3);
  layers.batteryGain.gain.setTargetAtTime(Math.max(0.00001, battVol), now, 0.5);

  // L13: Contact classification signature [Feature 11]
  // Find nearest alive contact and drive the signature oscillator
  let nearestSigDist = Infinity;
  let nearestSigType = "";
  for (const c of state.contacts) {
    if (!c.alive) continue;
    const dx = c.x - state.player.x;
    const dy = c.y - state.player.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < nearestSigDist) { nearestSigDist = d; nearestSigType = c.type; }
  }
  const sig = getContactSignature(nearestSigType);
  const sigParams = computeSignatureParams(sig, nearestSigDist);
  layers.sigOsc.frequency.setTargetAtTime(Math.max(20, sigParams.freq), now, SMOOTH);
  layers.sigLfo.frequency.setTargetAtTime(Math.max(0.1, sigParams.lfoRate), now, SMOOTH);
  layers.sigLfoGain.gain.setTargetAtTime(sigParams.vol * 0.6, now, SMOOTH);
  layers.sigGain.gain.setTargetAtTime(Math.max(0.00001, sigParams.vol), now, SMOOTH);

  // L14: Torpedo tracking tone [Feature 13]
  const torpDist = getActiveTorpedoDistance(state);
  if (torpDist !== null) {
    const torpFreq = getTorpedoTrackingFreq(torpDist);
    const torpVol = getTorpedoTrackingVolume(torpDist);
    const torpPulse = getTorpedoTrackingPulseRate(torpDist);
    layers.torpOsc.frequency.setTargetAtTime(torpFreq, now, 0.1);
    layers.torpLfo.frequency.setTargetAtTime(torpPulse, now, 0.1);
    layers.torpLfoGain.gain.setTargetAtTime(torpVol * 0.8, now, 0.1);
    layers.torpGain.gain.setTargetAtTime(Math.max(0.00001, torpVol), now, 0.2);
  } else {
    layers.torpGain.gain.setTargetAtTime(0.00001, now, 0.3);
  }

  // [Feature 5: Depth-Adaptive Acoustics] — update effects bus
  updateEffectsBusForDepth(state.player.depth);
}

function stopAmbientLayers(layers: AmbientLayers) {
  stopShephardSystem(layers.shepard);
  stopHeartbeat(layers.heartbeat);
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
    layers.batteryOsc, layers.batteryLfo,
    layers.sigOsc, layers.sigLfo,
    layers.torpOsc, layers.torpLfo,
  ];
  for (const n of nodes) { try { n.stop(); } catch { /* ok */ } }
}

// ─── Hook ──────────────────────────────────────────────────────────────────────

export function useAudioEngine(
  muted: boolean,
  state: GameState | null,
  corruption = 0,
  intensity: EnvironmentIntensity = DEFAULT_INTENSITY,
  paused = false,
) {
  const ctxRef        = useRef<AudioContext | null>(null);
  const masterRef     = useRef<GainNode | null>(null);
  const pinkRef       = useRef<AudioBuffer | null>(null);
  const ambientRef    = useRef<AmbientLayers | null>(null);
  const cooldownRef   = useRef(new CooldownTracker());
  const phaseRef      = useRef(new PhaseTracker());
  const creakRef      = useRef(new CreakScheduler());
  const speedRef      = useRef(new SpeedTracker());

  const ensureContext = async () => {
    if (muted) return null;

    if (!ctxRef.current) {
      const ctx = new window.AudioContext();
      const master = ctx.createGain();
      master.gain.value = 0.8;

      // [Feature 15: Dynamic Compressor + Limiter on master bus]
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = MASTER_COMPRESSOR.threshold;
      compressor.ratio.value = MASTER_COMPRESSOR.ratio;
      compressor.attack.value = MASTER_COMPRESSOR.attack;
      compressor.release.value = MASTER_COMPRESSOR.release;
      compressor.knee.value = MASTER_COMPRESSOR.knee;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = MASTER_LIMITER.threshold;
      limiter.ratio.value = MASTER_LIMITER.ratio;
      limiter.attack.value = MASTER_LIMITER.attack;
      limiter.release.value = MASTER_LIMITER.release;
      limiter.knee.value = MASTER_LIMITER.knee;

      // Chain: master → compressor → limiter → destination
      master.connect(compressor);
      compressor.connect(limiter);
      limiter.connect(ctx.destination);

      ctxRef.current = ctx;
      masterRef.current = master;
      pinkRef.current = makePinkNoiseBuffer(ctx);
    }

    const ctx = ctxRef.current;
    if (ctx.state === "suspended") await ctx.resume();

    if (!ambientRef.current && masterRef.current && pinkRef.current) {
      ambientRef.current = buildAmbientLayers(ctx, masterRef.current, pinkRef.current);
    }

    return ctx;
  };

  const playCue = async (cue: AudioCue | null, options?: CuePlayOptions) => {
    if (!cue || muted) return;

    // [Feature 3: Cooldown / Dedup]
    if (!options?.force && !cooldownRef.current.canPlay(cue)) return;
    cooldownRef.current.record(cue);

    await ensureContext();
    await Tone.start();

    // [Feature 4: Priority & Ducking]
    const priority = options?.priority ?? getCuePriority(cue);
    applyDuck(priority);

    // [Feature 1: Spatial Panning]
    if (options?.spatial && _bus) {
      const pan = bearingToPan(options.spatial.playerHeading, options.spatial.bearing);
      _bus.panner.pan.rampTo(pan, 0.05);

      // [Feature 2: Distance Attenuation]
      const distGain = distanceToGain(options.spatial.distance);
      // Apply distance attenuation via the bus channel volume temporarily
      const currentVol = _bus.channel.volume.value;
      const attenDb = 20 * Math.log10(Math.max(0.01, distGain));
      _bus.channel.volume.rampTo(currentVol + attenDb, 0.05);

      // Schedule reset of panner and volume after the cue finishes
      setTimeout(() => {
        if (_bus) {
          _bus.panner.pan.rampTo(0, 0.3);
          _bus.channel.volume.rampTo(-6, 0.3);
        }
      }, 2000);
    }

    // Play the cue
    switch (cue) {
      case "ping":             void playCuePing(); break;
      case "launch":           void playCueLaunch(); break;
      case "damage":           void playCueDamage(); break;
      case "monster":          void playCueMonster(); break;
      case "success":          void playCueSuccess(); break;
      case "terminal":         void playCueTerminal(); break;
      case "depth-charge":     void playCueDepthCharge(); break;
      case "explosion":        void playCueExplosion(); break;
      case "proximity-alert":  void playCueProximityAlert(); break;
      case "contact-new":      void playCueContactNew(); break;
      case "hull-scrape":      void playCueHullScrape(); break;
      case "ballast":          void playCueBallast(); break;
      case "warning":          void playCueWarning(); break;
      case "torpedo-incoming": void playCueTorpedoIncoming(); break;
      case "emergency-blow":   void playCueEmergencyBlow(); break;
      case "knuckle":          void playCueKnuckle(); break;
      case "barnacle":         void playCueBarnacle(); break;
      case "sonobuoy":         void playCueSonobuoy(); break;
      case "collapse":         void playCueCollapse(); break;
      case "leviathan":        void playCueLeviathan(); break;
      case "noisemaker":       void playCueNoisemaker(); break;
    }

    // [Feature 7: Sonar Return Echoes] — after ping, schedule echo blips
    if (cue === "ping" && state) {
      void playSonarReturnEchoes(state);
    }

    // [Feature 14: Underwater Comms Crackle] — on terminal cues, add radio static
    if (cue === "terminal" && state) {
      void playCommsCrackle(state.player.depth, corruption);
    }
  };

  // Ambient parameter update
  useEffect(() => {
    if (!state || !ambientRef.current || !ctxRef.current) return;
    updateAmbientLayers(ambientRef.current, state, ctxRef.current, corruption, intensity);

    // [Feature 8: Hull Creak System]
    const variant = creakRef.current.check(
      state.tick,
      state.player.hull,
      state.player.depth,
      Math.random(),
      Math.random(),
    );
    if (variant && !muted) {
      void playCreak(variant);
    }

    // [Feature 9: Phase Transition Stingers]
    const stinger = phaseRef.current.check(state.phase, state.ending);
    if (stinger && !muted) {
      void playStinger(stinger);
    }

    // [Feature 12: Speed Transition Sounds]
    const speedTransition = speedRef.current.check(state.player.speed);
    if (speedTransition && !muted) {
      void playSpeedTransition(speedTransition);
    }
  });

  // Mute/unmute
  useEffect(() => {
    if (!masterRef.current || !ctxRef.current) return;
    const now = ctxRef.current.currentTime;
    masterRef.current.gain.setTargetAtTime(muted ? 0.00001 : 0.8, now, 0.3);
    Tone.getDestination().volume.rampTo(muted ? -Infinity : -6, 0.3);
  }, [muted]);

  // Pause/resume
  useEffect(() => {
    if (!ctxRef.current) return;
    if (paused) { void ctxRef.current.suspend(); }
    else { void ctxRef.current.resume(); }
  }, [paused]);

  // Cleanup
  useEffect(() => {
    return () => {
      if (ambientRef.current) {
        stopAmbientLayers(ambientRef.current);
        ambientRef.current = null;
      }
      if (_duckTimer) { clearTimeout(_duckTimer); _duckTimer = null; }
      disposeBus();
      void ctxRef.current?.close();
    };
  }, []);

  return { playCue, ensureContext };
}
