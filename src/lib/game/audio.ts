"use client";

import { useEffect, useRef } from "react";
import * as Tone from "tone";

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
  highTension: boolean;
  bottomSitting: boolean;
  passiveSonar: boolean;
  barnacleAttached: boolean;
  inVent: boolean;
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

// ─── Tone.js effects bus ────────────────────────────────────────────────────────
//
// Shared effects chain for all cue sounds.  Gives everything the feel of
// propagating through water: reverb for cavernous space, ping-pong delay
// for sonar echoes, lowpass filter for depth attenuation.

interface EffectsBus {
  reverb: Tone.Reverb;
  delay: Tone.PingPongDelay;
  lpf: Tone.Filter;
  channel: Tone.Channel;   // master volume into Tone destination
}

let _bus: EffectsBus | null = null;

async function getEffectsBus(): Promise<EffectsBus> {
  if (_bus) return _bus;

  const reverb = new Tone.Reverb({ decay: 3.5, wet: 0.35, preDelay: 0.04 });
  await reverb.generate();
  const delay = new Tone.PingPongDelay({ delayTime: "8n", feedback: 0.2, wet: 0.15 });
  const lpf = new Tone.Filter({ frequency: 2800, type: "lowpass", rolloff: -12 });
  const channel = new Tone.Channel({ volume: -6 }).toDestination();

  // Chain: synth → lpf → reverb → delay → channel → destination
  lpf.connect(reverb);
  reverb.connect(delay);
  delay.connect(channel);

  _bus = { reverb, delay, lpf, channel };
  return _bus;
}

function disposeBus() {
  if (!_bus) return;
  _bus.reverb.dispose();
  _bus.delay.dispose();
  _bus.lpf.dispose();
  _bus.channel.dispose();
  _bus = null;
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
  // Dispose well after the tail fades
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

  // Primary ping — FM gives that metallic sonar ring
  const ping = new Tone.FMSynth({
    harmonicity: 3, modulationIndex: 4,
    oscillator: { type: "sine" },
    envelope: { attack: 0.005, decay: 0.4, sustain: 0, release: 0.6 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.002, decay: 0.3, sustain: 0, release: 0.4 },
    volume: -14,
  }).connect(bus.lpf);
  fireOnce(ping, "E5", 0.5, now);

  // Sub-octave body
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

  // Pressure thump — membrane synth for punchy transient
  const thump = new Tone.MembraneSynth({
    pitchDecay: 0.15, octaves: 3, envelope: { attack: 0.002, decay: 0.25, sustain: 0, release: 0.2 },
    volume: -10,
  }).connect(bus.lpf);
  fireOnce(thump, "C2", 0.25, now);

  // Rising motor sweep — FM for metallic propeller whine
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

  // Metallic impact — MetalSynth gives bell-like overtones
  const impact = new Tone.MetalSynth({
    envelope: { attack: 0.001, decay: 1.2, release: 0.8 },
    harmonicity: 3.1, modulationIndex: 16, resonance: 2800, octaves: 1.5,
    volume: -12,
  }).connect(bus.lpf);
  impact.frequency.value = 140;
  impact.triggerAttackRelease("8n", now);
  setTimeout(() => { try { impact.dispose(); } catch { /* ok */ } }, 5000);

  // Hull noise burst
  const burst = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.003, decay: 0.25, sustain: 0, release: 0.15 },
    volume: -14,
  }).connect(bus.lpf);
  fireNoise(burst, 0.3, now);

  // Structural creak — FM with slow wobble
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

// Depth charge: distant underwater boom — membrane + reverb-heavy noise
async function playCueDepthCharge() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  // Deep boom
  const boom = new Tone.MembraneSynth({
    pitchDecay: 0.5, octaves: 4,
    envelope: { attack: 0.005, decay: 0.8, sustain: 0, release: 1.0 },
    volume: -8,
  }).connect(bus.lpf);
  fireOnce(boom, "E1", 1.0, now);

  // Rumble splash — brown noise through filter
  const rumble = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.01, decay: 0.7, sustain: 0.1, release: 0.5 },
    volume: -12,
  }).connect(bus.lpf);
  fireNoise(rumble, 0.9, now + 0.01);

  // Echoing tail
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

  // Infrasonic FM pulse — the creature's presence
  const pulse = new Tone.FMSynth({
    harmonicity: 0.5, modulationIndex: 6,
    oscillator: { type: "sine" },
    envelope: { attack: 0.3, decay: 1.5, sustain: 0.1, release: 0.8 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.4, decay: 1.0, sustain: 0.2, release: 0.6 },
    volume: -10,
  }).connect(bus.lpf);
  fireOnce(pulse, 22, 2.2, now);

  // Dissonant overtone shimmer
  const shimmer = new Tone.AMSynth({
    harmonicity: 2.7,
    oscillator: { type: "sine" },
    envelope: { attack: 0.15, decay: 1.6, sustain: 0, release: 0.6 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.2, decay: 1.2, sustain: 0.1, release: 0.4 },
    volume: -22,
  }).connect(bus.lpf);
  fireOnce(shimmer, "F#1", 1.8, now + 0.1);

  // Bio-acoustic breath — filtered noise swell
  const breath = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.5, decay: 1.2, sustain: 0.1, release: 0.4 },
    volume: -18,
  }).connect(bus.lpf);
  fireNoise(breath, 1.5, now + 0.5);
}

// Kill confirmation: ascending FM arpeggio with warm reverb tail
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

  // Warm pad beneath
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

// Explosion: deep underwater detonation — massive membrane + FM rumble + noise debris
async function playCueExplosion() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  // Detonation — heavy membrane hit
  const det = new Tone.MembraneSynth({
    pitchDecay: 0.3, octaves: 5,
    envelope: { attack: 0.002, decay: 0.6, sustain: 0.05, release: 0.8 },
    volume: -6,
  }).connect(bus.lpf);
  fireOnce(det, "C1", 0.8, now);

  // Debris crackle — white noise burst
  const debris = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.01, decay: 0.4, sustain: 0.05, release: 0.2 },
    volume: -10,
  }).connect(bus.lpf);
  fireNoise(debris, 0.5, now + 0.02);

  // Underwater pressure wave — FM sub-bass
  const wave = new Tone.FMSynth({
    harmonicity: 0.5, modulationIndex: 4,
    oscillator: { type: "sine" },
    envelope: { attack: 0.04, decay: 1.5, sustain: 0, release: 0.8 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.05, decay: 1.0, sustain: 0, release: 0.5 },
    volume: -12,
  }).connect(bus.lpf);
  fireOnce(wave, "E1", 2.0, now + 0.05);

  // Reverberant tail — low triangle rumble
  const tail = new Tone.Synth({
    oscillator: { type: "triangle" },
    envelope: { attack: 0.1, decay: 1.8, sustain: 0, release: 0.5 },
    volume: -20,
  }).connect(bus.lpf);
  fireOnce(tail, "B0", 2.0, now + 0.15);
}

// Proximity alert: urgent double-chirp — FM for that electronic sonar feel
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

  // Undertone body
  const body = new Tone.Synth({
    oscillator: { type: "sine" },
    envelope: { attack: 0.01, decay: 0.2, sustain: 0, release: 0.1 },
    volume: -24,
  }).connect(bus.lpf);
  fireOnce(body, "A3", 0.25, now);
}

// Contact new: soft sonar blip with FM shimmer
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

  // Lower harmonic echo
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

  // Metallic grinding — MetalSynth at low frequency
  const grind = new Tone.MetalSynth({
    envelope: { attack: 0.01, decay: 0.5, release: 0.3 },
    harmonicity: 2.4, modulationIndex: 12, resonance: 1200, octaves: 2,
    volume: -14,
  }).connect(bus.lpf);
  grind.frequency.value = 200;
  grind.triggerAttackRelease(0.6, now);
  setTimeout(() => { try { grind.dispose(); } catch { /* ok */ } }, 4000);

  // Scraping noise
  const scrape = new Tone.NoiseSynth({
    noise: { type: "pink" },
    envelope: { attack: 0.02, decay: 0.35, sustain: 0.1, release: 0.15 },
    volume: -14,
  }).connect(bus.lpf);
  fireNoise(scrape, 0.5, now);

  // Low structural groan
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

  // Rushing water — filtered noise swell
  const rush = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.06, decay: 0.8, sustain: 0.2, release: 0.4 },
    volume: -10,
  }).connect(bus.lpf);
  fireNoise(rush, 1.2, now);

  // Tank thud
  const thud = new Tone.MembraneSynth({
    pitchDecay: 0.1, octaves: 2,
    envelope: { attack: 0.002, decay: 0.2, sustain: 0, release: 0.15 },
    volume: -14,
  }).connect(bus.lpf);
  fireOnce(thud, "F1", 0.25, now + 0.02);

  // Valve hiss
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

  // Descending motor whine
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

  // Water displacement burst
  const whoosh = new Tone.NoiseSynth({
    noise: { type: "pink" },
    envelope: { attack: 0.05, decay: 0.3, sustain: 0.1, release: 0.2 },
    volume: -14,
  }).connect(bus.lpf);
  fireNoise(whoosh, 0.5, now + 0.1);

  // Sharp alert ping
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

// Emergency blow: violent ballast dump — rushing air + rising pitch + hull stress
async function playCueEmergencyBlow() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  // Massive air rush
  const rush = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.02, decay: 1.2, sustain: 0.3, release: 0.6 },
    volume: -6,
  }).connect(bus.lpf);
  fireNoise(rush, 2.0, now);

  // Rising pitch — ascending emergency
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

  // Tank thump
  const thump = new Tone.MembraneSynth({
    pitchDecay: 0.2, octaves: 3,
    envelope: { attack: 0.002, decay: 0.4, sustain: 0, release: 0.3 },
    volume: -8,
  }).connect(bus.lpf);
  fireOnce(thump, "D1", 0.5, now + 0.05);
}

// Knuckle turn: sharp cavitation burst — bubble noise + metallic snap
async function playCueKnuckle() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  // Cavitation burst — white noise snap
  const cav = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.001, decay: 0.15, sustain: 0, release: 0.1 },
    volume: -10,
  }).connect(bus.lpf);
  fireNoise(cav, 0.2, now);

  // Metallic rudder snap
  const snap = new Tone.MetalSynth({
    envelope: { attack: 0.001, decay: 0.3, release: 0.15 },
    harmonicity: 4, modulationIndex: 14, resonance: 2000, octaves: 1,
    volume: -14,
  }).connect(bus.lpf);
  snap.frequency.value = 400;
  snap.triggerAttackRelease("16n", now + 0.02);
  setTimeout(() => { try { snap.dispose(); } catch { /* ok */ } }, 3000);

  // Water turbulence trail
  const turb = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.05, decay: 0.6, sustain: 0.1, release: 0.3 },
    volume: -16,
  }).connect(bus.lpf);
  fireNoise(turb, 0.8, now + 0.05);
}

// Barnacle attach: wet organic squelch + crackling
async function playCueBarnacle() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  // Wet squelch — FM with rapid modulation
  const squelch = new Tone.FMSynth({
    harmonicity: 5, modulationIndex: 12,
    oscillator: { type: "sine" },
    envelope: { attack: 0.002, decay: 0.2, sustain: 0, release: 0.1 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.003, decay: 0.15, sustain: 0, release: 0.08 },
    volume: -14,
  }).connect(bus.lpf);
  fireOnce(squelch, "G3", 0.25, now);

  // Crackling attachment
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

  // Splash
  const splash = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.005, decay: 0.12, sustain: 0, release: 0.08 },
    volume: -16,
  }).connect(bus.lpf);
  fireNoise(splash, 0.15, now);

  // Sonar chirp — short ascending ping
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

// Collapse: deep rumbling cave-in — low membrane + noise debris + sustained rumble
async function playCueCollapse() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  // Initial impact
  const impact = new Tone.MembraneSynth({
    pitchDecay: 0.4, octaves: 4,
    envelope: { attack: 0.003, decay: 1.0, sustain: 0.1, release: 0.8 },
    volume: -6,
  }).connect(bus.lpf);
  fireOnce(impact, "D1", 1.2, now);

  // Rock debris noise
  const debris = new Tone.NoiseSynth({
    noise: { type: "brown" },
    envelope: { attack: 0.05, decay: 1.5, sustain: 0.2, release: 0.6 },
    volume: -8,
  }).connect(bus.lpf);
  fireNoise(debris, 2.0, now + 0.1);

  // Sustained low rumble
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

// Leviathan: massive infrasonic presence — enormous low pulse + dissonant harmonics + pressure wave
async function playCueLeviathan() {
  const bus = await getEffectsBus();
  const now = Tone.now();

  // Enormous infrasonic pulse
  const pulse = new Tone.FMSynth({
    harmonicity: 0.25, modulationIndex: 8,
    oscillator: { type: "sine" },
    envelope: { attack: 0.5, decay: 2.5, sustain: 0.2, release: 1.2 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.6, decay: 2.0, sustain: 0.3, release: 0.8 },
    volume: -6,
  }).connect(bus.lpf);
  fireOnce(pulse, 18, 3.5, now);

  // Dissonant overtones — tritone interval for dread
  const dread = new Tone.AMSynth({
    harmonicity: Math.SQRT2, // tritone
    oscillator: { type: "sine" },
    envelope: { attack: 0.3, decay: 2.0, sustain: 0.1, release: 0.8 },
    modulation: { type: "sine" },
    modulationEnvelope: { attack: 0.4, decay: 1.5, sustain: 0.1, release: 0.6 },
    volume: -16,
  }).connect(bus.lpf);
  fireOnce(dread, "Eb1", 2.5, now + 0.2);

  // Pressure wave — everything gets quiet then booms
  const wave = new Tone.MembraneSynth({
    pitchDecay: 0.8, octaves: 3,
    envelope: { attack: 0.01, decay: 1.5, sustain: 0.05, release: 1.0 },
    volume: -10,
  }).connect(bus.lpf);
  fireOnce(wave, "B0", 2.0, now + 0.8);

  // Bio-acoustic breath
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

  // Launch thump (lighter than regular torpedo)
  const thump = new Tone.MembraneSynth({
    pitchDecay: 0.1, octaves: 2,
    envelope: { attack: 0.002, decay: 0.2, sustain: 0, release: 0.15 },
    volume: -14,
  }).connect(bus.lpf);
  fireOnce(thump, "E2", 0.2, now);

  // Electronic warble — the noisemaker activating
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

  // Static burst — the noise cloud
  const burst = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.08, decay: 0.5, sustain: 0.15, release: 0.3 },
    volume: -12,
  }).connect(bus.lpf);
  fireNoise(burst, 0.8, now + 0.3);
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
    try { v.osc.stop(); } catch { /* already stopped */ }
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

const DEFAULT_INTENSITY: EnvironmentIntensity = { total: 0, crush: 0, proximity: 0, pursuit: 0, tier: "calm", nearestDist: Infinity, nearestType: "", pursuers: 0, highTension: false, bottomSitting: false, passiveSonar: false, barnacleAttached: false, inVent: false };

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

  // High tension: boost all stress-related layers
  if (intensity.highTension) {
    // Tension string intensifies
    layers.tensionGain.gain.setTargetAtTime(Math.max(stressNorm, 0.6) * 0.040, now, SMOOTH * 0.3);
    layers.tensionVibGain.gain.setTargetAtTime(Math.max(stressNorm, 0.6) * 25, now, SMOOTH * 0.3);
    // Shepard accelerates
    layers.shepard.descentRate += 0.08;
    layers.shepard.masterVol = Math.max(layers.shepard.masterVol, 0.016);
    // Engine sounds strained
    layers.engGain.gain.setTargetAtTime(Math.max(engParams.vol, 0.040), now, SMOOTH * 0.4);
  }

  // Bottom sitting: near silence — only deep hum and faint water noise
  if (intensity.bottomSitting) {
    layers.engGain.gain.setTargetAtTime(0.002, now, SMOOTH * 0.5);
    layers.noiseGain.gain.setTargetAtTime(noiseParams.vol * 0.3, now, SMOOTH);
  }

  // Passive sonar: engine quieter, water noise slightly boosted (listening mode)
  if (intensity.passiveSonar) {
    layers.engGain.gain.setTargetAtTime(engParams.vol * 0.5, now, SMOOTH);
    layers.noiseGain.gain.setTargetAtTime(noiseParams.vol * 1.3, now, SMOOTH);
  }

  // Barnacle attached: subtle crackling/scraping undertone via noise boost
  if (intensity.barnacleAttached) {
    layers.noiseFilter.frequency.setTargetAtTime(Math.max(noiseParams.freq, 400), now, SMOOTH);
    layers.noiseGain.gain.setTargetAtTime(noiseParams.vol * 1.5, now, SMOOTH * 0.5);
  }

  // In thermal vent: hissing noise, deeper hum
  if (intensity.inVent) {
    layers.noiseFilter.frequency.setTargetAtTime(Math.max(noiseParams.freq, 500), now, SMOOTH * 0.5);
    layers.noiseGain.gain.setTargetAtTime(noiseParams.vol * 1.8, now, SMOOTH * 0.5);
    layers.deepOsc.frequency.setTargetAtTime(48, now, SMOOTH);
    layers.deepGain.gain.setTargetAtTime(0.022, now, SMOOTH);
  }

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
    try { n.stop(); } catch { /* already stopped */ }
  }
}

// ─── Hook ──────────────────────────────────────────────────────────────────────

export function useAudioEngine(muted: boolean, state: GameState | null, corruption = 0, intensity: EnvironmentIntensity = DEFAULT_INTENSITY, paused = false) {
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
    // Ensure both the raw AudioContext (for ambient layers) and Tone.js are started
    await ensureContext();
    await Tone.start();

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
      case "torpedo-incoming":  void playCueTorpedoIncoming(); break;
      case "emergency-blow":   void playCueEmergencyBlow(); break;
      case "knuckle":          void playCueKnuckle(); break;
      case "barnacle":         void playCueBarnacle(); break;
      case "sonobuoy":         void playCueSonobuoy(); break;
      case "collapse":         void playCueCollapse(); break;
      case "leviathan":        void playCueLeviathan(); break;
      case "noisemaker":       void playCueNoisemaker(); break;
    }
  };

  // Ambient parameter update — runs after every render (state change = re-render = re-sync)
  useEffect(() => {
    if (!state || !ambientRef.current || !ctxRef.current) return;
    updateAmbientLayers(ambientRef.current, state, ctxRef.current, corruption, intensity);
  });

  // Mute/unmute via master gain fade (both raw AudioContext ambient + Tone.js cues)
  useEffect(() => {
    if (!masterRef.current || !ctxRef.current) return;
    const now = ctxRef.current.currentTime;
    masterRef.current.gain.setTargetAtTime(muted ? 0.00001 : 0.8, now, 0.3);
    // Tone.js destination mute
    Tone.getDestination().volume.rampTo(muted ? -Infinity : -6, 0.3);
  }, [muted]);

  // Pause/resume AudioContext when paused changes
  useEffect(() => {
    if (!ctxRef.current) return;
    if (paused) {
      void ctxRef.current.suspend();
    } else {
      void ctxRef.current.resume();
    }
  }, [paused]);

  // Clean up AudioContext + Tone.js effects bus on unmount
  useEffect(() => {
    return () => {
      if (ambientRef.current) {
        stopAmbientLayers(ambientRef.current);
        ambientRef.current = null;
      }
      disposeBus();
      void ctxRef.current?.close();
    };
  }, []);

  return { playCue, ensureContext };
}
