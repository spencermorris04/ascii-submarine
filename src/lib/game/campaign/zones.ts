import type { ZoneGraph, ZoneTemplate } from "../types";
import { TERRAIN_LANDMARKS } from "../terrain";

// ─── Zone Templates ──────────────────────────────────────────────────────────
//
// Tiers:
//   1 (zones 1-2):  Linear, military ops
//   2 (zones 3-4):  Branching, military + early weirdness
//   3 (zones 5-6):  Branching, transitional to horror
//   4 (zone 7):     Branching, full horror
//   5 (zone 8):     Linear, boss (The Choir)

// Shared guided-tutorial zone config (reused by training-ops alias)
const TUTORIAL_GUIDED_ZONE: ZoneTemplate = {
  id: "tutorial-guided",
  tier: 0,
  name: "Basic Training",
  briefing: [
    "Welcome aboard, Captain. I am ORPHEUS — your tactical AI.",
    "This is a guided training exercise. I will walk you through every system on this vessel.",
    "Follow my instructions carefully. I will unlock controls as you learn each system.",
    "Your mission: locate and destroy one training target, then reach extraction.",
  ],
  enemies: [
    { type: "submarine", label: "Training Drone", depth: "deep", behavior: "patrol", speed: 0.5, hp: 1, spawnMin: 35, spawnMax: 55 },
  ],
  obstacles: [],
  requiredKills: { subs: 1, boats: 0 },
  extractionOffset: TERRAIN_LANDMARKS.extractionBay,
  monsterPresence: "none",
  corruptionGain: 0,
  baseSalvage: 40,
  familyConfig: { family: "patrol-hunt" },
  debriefNarrative: {
    "clean-extraction": [
      "Training exercise complete. All objectives met.",
      "Solid first deployment, Captain. You've demonstrated basic proficiency.",
      "Ready for advanced training.",
    ],
    "compromised-extraction": [
      "Target neutralized, but your approach was detected.",
      "Stealth is your greatest asset. Work on noise discipline in the next exercise.",
    ],
    "destroyed": [
      "Training vessel lost.",
      "Review: monitor hull integrity, manage battery reserves, use depth changes to evade.",
      "Training can be repeated.",
    ],
    "depleted": [
      "Battery failure during training exercise.",
      "Silent speed (1) conserves battery. Flank speed (3) drains it rapidly.",
      "Balance speed against endurance.",
    ],
  },
  routeHint: "Guided training. ORPHEUS walks you through all systems step by step.",
};

export const ZONE_TEMPLATES: Record<string, ZoneTemplate> = {
  // ─── Tier 0: Tutorial ───────────────────────────────────────────────────────

  "tutorial-guided": TUTORIAL_GUIDED_ZONE,

  "tutorial-supervised": {
    id: "tutorial-supervised",
    tier: 0,
    name: "Advanced Training",
    briefing: [
      "Good to see you again, Captain. This exercise has less hand-holding.",
      "Two submarine targets and a surface vessel. Destroy them all and extract.",
      "I'll be watching, but I'll only step in if you seem stuck.",
      "Show me what you learned. Use everything at your disposal.",
    ],
    enemies: [
      { type: "submarine", label: "Training Sub Alpha", depth: "deep", behavior: "patrol", speed: 0.8, hp: 2, spawnMin: 30, spawnMax: 55 },
      { type: "submarine", label: "Training Sub Beta", depth: "periscope", behavior: "patrol", speed: 0.9, hp: 2, spawnMin: 40, spawnMax: 65 },
      { type: "boat", label: "Training Surface Contact", depth: "surface", behavior: "surface-run", speed: 1.2, hp: 1, spawnMin: 25, spawnMax: 50 },
    ],
    obstacles: [
      { label: "Rock Formation", depth: "deep", spawnMin: 20, spawnMax: 60 },
    ],
    requiredKills: { subs: 2, boats: 1 },
    extractionOffset: TERRAIN_LANDMARKS.extractionBay,
    monsterPresence: "none",
    corruptionGain: 0,
    baseSalvage: 80,
    familyConfig: { family: "patrol-hunt" },
    debriefNarrative: {
      "clean-extraction": [
        "All targets neutralized. Clean extraction.",
        "You're ready for live operations, Captain.",
      ],
      "compromised-extraction": [
        "Targets down, but your signature was detected multiple times.",
        "In the field, detection means depth charges. Sharpen your stealth.",
      ],
      "destroyed": [
        "Training vessel destroyed.",
        "Multiple contacts require careful target prioritization.",
        "Engage one at a time. Use depth and quiet running between engagements.",
      ],
      "depleted": [
        "Battery exhaustion during multi-target exercise.",
        "With multiple targets, battery management becomes critical.",
        "Plan your engagements around silent speed transit between contacts.",
      ],
    },
    routeHint: "Semi-guided training. Multiple targets. ORPHEUS assists if you're stuck.",
  },

  // Backward-compatible alias for saves referencing "training-ops"
  "training-ops": { ...TUTORIAL_GUIDED_ZONE, id: "training-ops", name: "Training Ops" },

  // ─── Tier 1: Linear Military ──────────────────────────────────────────────

  "patrol": {
    id: "patrol",
    tier: 1,
    name: "North Patrol",
    briefing: [
      "Standard search-and-destroy. Two syndicate submarines and a relay boat operating in sector ECHO-4.",
      "Eliminate all targets, then break for the extraction corridor.",
    ],
    enemies: [
      { type: "submarine", label: "Boreal Echo", depth: "deep", behavior: "patrol", speed: 1.1, hp: 2, spawnMin: 30, spawnMax: 90 },
      { type: "submarine", label: "Silt Choir", depth: "abyss", behavior: "patrol", speed: 0.95, hp: 2, spawnMin: 55, spawnMax: 120 },
      { type: "boat", label: "Patrol Boat Pale-3", depth: "surface", behavior: "surface-run", speed: 1.35, hp: 1, spawnMin: 40, spawnMax: 100 },
    ],
    obstacles: [
      { label: "Jagged Reef", depth: "deep", spawnMin: 18, spawnMax: 70 },
      { label: "Wreck Column", depth: "deep", spawnMin: 22, spawnMax: 80 },
      { label: "Basalt Needle", depth: "abyss", spawnMin: 25, spawnMax: 90 },
      { label: "Collapsed Hull", depth: "periscope", spawnMin: 20, spawnMax: 75 },
      { label: "Stone Shelf", depth: "deep", spawnMin: 30, spawnMax: 100 },
      { label: "Pressure Ridge", depth: "abyss", spawnMin: 15, spawnMax: 60 },
      { label: "Sunken Pylon", depth: "deep", spawnMin: 12, spawnMax: 50 },
    ],
    requiredKills: { subs: 2, boats: 1 },
    extractionOffset: { x: TERRAIN_LANDMARKS.seAbyss.x, y: TERRAIN_LANDMARKS.seAbyss.y },
    monsterPresence: "active",
    corruptionGain: 0,
    baseSalvage: 100,
  },

  "deep-recon": {
    id: "deep-recon",
    tier: 1,
    name: "Deep Recon",
    briefing: [
      "Advance through sector FOXTROT-2. Syndicate patrols are thicker here.",
      "Intelligence suggests a third submarine — hull signature unknown.",
    ],
    enemies: [
      { type: "submarine", label: "Barren Signal", depth: "deep", behavior: "patrol", speed: 1.15, hp: 2, spawnMin: 35, spawnMax: 95 },
      { type: "submarine", label: "Pale Anchor", depth: "deep", behavior: "patrol", speed: 1.0, hp: 2, spawnMin: 40, spawnMax: 100 },
      { type: "boat", label: "Relay Vessel Pale-7", depth: "surface", behavior: "surface-run", speed: 1.4, hp: 1, spawnMin: 35, spawnMax: 85 },
      { type: "boat", label: "Picket Boat Pale-9", depth: "surface", behavior: "surface-run", speed: 1.3, hp: 1, spawnMin: 50, spawnMax: 110 },
    ],
    obstacles: [
      { label: "Iron Shoal", depth: "deep", spawnMin: 20, spawnMax: 75 },
      { label: "Vent Stack", depth: "abyss", spawnMin: 30, spawnMax: 90 },
      { label: "Tangled Net", depth: "periscope", spawnMin: 15, spawnMax: 65 },
      { label: "Debris Field", depth: "deep", spawnMin: 25, spawnMax: 85 },
      { label: "Rock Spine", depth: "abyss", spawnMin: 20, spawnMax: 70 },
    ],
    requiredKills: { subs: 2, boats: 1 },
    extractionOffset: { x: TERRAIN_LANDMARKS.swGrotto.x, y: TERRAIN_LANDMARKS.swGrotto.y },
    monsterPresence: "distant",
    corruptionGain: 0,
    baseSalvage: 110,
  },

  // ─── Tier 2: Branching Military + Early Weirdness ─────────────────────────

  "convoy-route": {
    id: "convoy-route",
    tier: 2,
    name: "Convoy Route",
    briefing: [
      "Heavy surface traffic. A syndicate convoy is transiting sector GOLF-6.",
      "Multiple relay boats — eliminate them before they fix your position.",
    ],
    enemies: [
      { type: "submarine", label: "Grave Tide", depth: "deep", behavior: "patrol", speed: 1.2, hp: 2, spawnMin: 40, spawnMax: 100 },
      { type: "destroyer", label: "Pale Hammer DDG-7", depth: "surface", behavior: "patrol", speed: 1.6, hp: 3, spawnMin: 50, spawnMax: 110 },
      { type: "boat", label: "Relay Tender Pale-12", depth: "surface", behavior: "surface-run", speed: 1.3, hp: 1, spawnMin: 35, spawnMax: 90 },
      { type: "boat", label: "Signal Boat Pale-14", depth: "surface", behavior: "surface-run", speed: 1.35, hp: 1, spawnMin: 45, spawnMax: 100 },
    ],
    obstacles: [
      { label: "Container Wreck", depth: "periscope", spawnMin: 20, spawnMax: 70 },
      { label: "Anchor Chain", depth: "deep", spawnMin: 15, spawnMax: 60 },
      { label: "Coral Head", depth: "deep", spawnMin: 25, spawnMax: 80 },
    ],
    requiredKills: { subs: 1, boats: 2 },
    extractionOffset: { x: TERRAIN_LANDMARKS.extractionBay.x, y: TERRAIN_LANDMARKS.extractionBay.y },
    monsterPresence: "none",
    corruptionGain: 2,
    baseSalvage: 130,
  },

  "the-trench": {
    id: "the-trench",
    tier: 2,
    name: "The Trench",
    briefing: [
      "Operating in the Rennick Trench. Depth exceeds charts.",
      "Sonar has picked up biological returns below the thermocline. Stay focused.",
    ],
    enemies: [
      { type: "submarine", label: "Rift Keeper", depth: "abyss", behavior: "patrol", speed: 0.9, hp: 3, spawnMin: 45, spawnMax: 110 },
      { type: "submarine", label: "Blind Meridian", depth: "deep", behavior: "patrol", speed: 1.05, hp: 2, spawnMin: 50, spawnMax: 100 },
      { type: "boat", label: "Survey Boat Pale-16", depth: "surface", behavior: "surface-run", speed: 1.25, hp: 1, spawnMin: 40, spawnMax: 90 },
    ],
    obstacles: [
      { label: "Trench Wall", depth: "abyss", spawnMin: 20, spawnMax: 65 },
      { label: "Thermal Vent", depth: "abyss", spawnMin: 25, spawnMax: 80 },
      { label: "Sediment Column", depth: "deep", spawnMin: 18, spawnMax: 70 },
      { label: "Collapsed Shelf", depth: "deep", spawnMin: 30, spawnMax: 90 },
    ],
    requiredKills: { subs: 2, boats: 1 },
    extractionOffset: { x: TERRAIN_LANDMARKS.nwGrotto.x, y: TERRAIN_LANDMARKS.nwGrotto.y },
    monsterPresence: "aggressive",
    corruptionGain: 5,
    baseSalvage: 140,
  },

  "silent-corridor": {
    id: "silent-corridor",
    tier: 2,
    name: "Silent Corridor",
    briefing: [
      "Stealth transit through a narrow patrol corridor. Torpedo supply is limited.",
      "Three submarines operating overlapping search patterns. Do not get triangulated.",
    ],
    enemies: [
      { type: "submarine", label: "Ash Whisper", depth: "deep", behavior: "patrol", speed: 1.15, hp: 2, spawnMin: 30, spawnMax: 80 },
      { type: "submarine", label: "Cold Lattice", depth: "deep", behavior: "patrol", speed: 1.1, hp: 2, spawnMin: 40, spawnMax: 95 },
      { type: "submarine", label: "Iron Hymn", depth: "abyss", behavior: "patrol", speed: 1.0, hp: 2, spawnMin: 50, spawnMax: 110 },
      { type: "boat", label: "Listening Post Pale-18", depth: "surface", behavior: "surface-run", speed: 1.2, hp: 1, spawnMin: 35, spawnMax: 85 },
    ],
    obstacles: [
      { label: "Mine Chain", depth: "deep", spawnMin: 15, spawnMax: 55 },
      { label: "Sensor Buoy", depth: "periscope", spawnMin: 20, spawnMax: 70 },
      { label: "Cable Tangle", depth: "deep", spawnMin: 25, spawnMax: 75 },
      { label: "Wreck Heap", depth: "abyss", spawnMin: 30, spawnMax: 85 },
    ],
    requiredKills: { subs: 2, boats: 1 },
    extractionOffset: { x: TERRAIN_LANDMARKS.northVault.x, y: TERRAIN_LANDMARKS.northVault.y },
    monsterPresence: "distant",
    corruptionGain: 3,
    baseSalvage: 150,
  },

  // ─── Tier 3: Transitional to Horror ───────────────────────────────────────

  "the-shelf": {
    id: "the-shelf",
    tier: 3,
    name: "The Shelf",
    briefing: [
      "Continental shelf operations. Sonar conditions are degraded.",
      "Reports of contacts that appear and disappear without explanation.",
    ],
    enemies: [
      { type: "submarine", label: "Pale Witness", depth: "deep", behavior: "patrol", speed: 1.2, hp: 3, spawnMin: 35, spawnMax: 90 },
      { type: "submarine", label: "Hull 7", depth: "abyss", behavior: "patrol", speed: 1.0, hp: 2, spawnMin: 50, spawnMax: 110 },
      { type: "destroyer", label: "Pale Reaper DDG-11", depth: "surface", behavior: "patrol", speed: 1.5, hp: 3, spawnMin: 40, spawnMax: 100 },
      { type: "echo-hunter", label: "Echo-Hunter Alpha", depth: "deep", behavior: "drift", speed: 0, hp: 1, spawnMin: 60, spawnMax: 120 },
      { type: "boat", label: "Patrol Craft Pale-21", depth: "surface", behavior: "surface-run", speed: 1.4, hp: 1, spawnMin: 30, spawnMax: 80 },
    ],
    obstacles: [
      { label: "Shelf Edge", depth: "deep", spawnMin: 20, spawnMax: 70 },
      { label: "Fossil Bed", depth: "abyss", spawnMin: 25, spawnMax: 80 },
      { label: "Silt Bank", depth: "deep", spawnMin: 15, spawnMax: 65 },
    ],
    requiredKills: { subs: 2, boats: 1 },
    extractionOffset: { x: TERRAIN_LANDMARKS.deadEnd.x, y: TERRAIN_LANDMARKS.deadEnd.y },
    monsterPresence: "aggressive",
    corruptionGain: 12,
    baseSalvage: 160,
  },

  "graveyard-drift": {
    id: "graveyard-drift",
    tier: 3,
    name: "Graveyard Drift",
    briefing: [
      "Ship graveyard. Dozens of wrecks on the bottom — some from conflicts that never happened.",
      "Not everything on sonar is what it appears to be.",
    ],
    enemies: [
      { type: "submarine", label: "Rust Sermon", depth: "deep", behavior: "patrol", speed: 1.1, hp: 2, spawnMin: 40, spawnMax: 100 },
      { type: "submarine", label: "Ghost Hull", depth: "deep", behavior: "patrol", speed: 0.95, hp: 3, spawnMin: 45, spawnMax: 105 },
      { type: "mimic", label: "Wreck Return", depth: "deep", behavior: "drift", speed: 0.6, hp: 99, spawnMin: 30, spawnMax: 80 },
      { type: "boat", label: "Salvage Boat Pale-23", depth: "surface", behavior: "surface-run", speed: 1.3, hp: 1, spawnMin: 35, spawnMax: 85 },
    ],
    obstacles: [
      { label: "Sunken Freighter", depth: "deep", spawnMin: 15, spawnMax: 60 },
      { label: "Destroyer Hull", depth: "deep", spawnMin: 20, spawnMax: 70 },
      { label: "Capsized Tanker", depth: "periscope", spawnMin: 18, spawnMax: 65 },
      { label: "Torpedo Wreck", depth: "abyss", spawnMin: 25, spawnMax: 80 },
      { label: "Unknown Hull", depth: "deep", spawnMin: 30, spawnMax: 90 },
      { label: "Bent Mast", depth: "periscope", spawnMin: 12, spawnMax: 55 },
    ],
    requiredKills: { subs: 2, boats: 1 },
    extractionOffset: { x: TERRAIN_LANDMARKS.extractionBay.x, y: TERRAIN_LANDMARKS.extractionBay.y },
    monsterPresence: "active",
    corruptionGain: 14,
    baseSalvage: 170,
  },

  "pressure-front": {
    id: "pressure-front",
    tier: 3,
    name: "Pressure Front",
    briefing: [
      "Deep abyss operations. Crush depth warnings are expected.",
      "Something is moving down there. It is not a submarine.",
    ],
    enemies: [
      { type: "submarine", label: "Abyss Warden", depth: "abyss", behavior: "patrol", speed: 1.0, hp: 3, spawnMin: 40, spawnMax: 100 },
      { type: "submarine", label: "Null Bearing", depth: "deep", behavior: "patrol", speed: 1.15, hp: 2, spawnMin: 35, spawnMax: 90 },
      { type: "depth-worm", label: "Pressure Worm", depth: "abyss", behavior: "stalk", speed: 1.2, hp: 3, spawnMin: 70, spawnMax: 130 },
      { type: "boat", label: "Relay Boat Pale-25", depth: "surface", behavior: "surface-run", speed: 1.35, hp: 1, spawnMin: 40, spawnMax: 90 },
    ],
    obstacles: [
      { label: "Pressure Crack", depth: "abyss", spawnMin: 20, spawnMax: 70 },
      { label: "Basalt Pillar", depth: "abyss", spawnMin: 25, spawnMax: 80 },
      { label: "Vent Cluster", depth: "deep", spawnMin: 18, spawnMax: 65 },
    ],
    requiredKills: { subs: 2, boats: 1 },
    extractionOffset: { x: TERRAIN_LANDMARKS.seAbyss.x, y: TERRAIN_LANDMARKS.seAbyss.y },
    monsterPresence: "aggressive",
    corruptionGain: 16,
    baseSalvage: 180,
  },

  // ─── Tier 4: Full Horror ──────────────────────────────────────────────────

  "the-lattice": {
    id: "the-lattice",
    tier: 4,
    name: "The Lattice",
    briefing: [
      "You have entered the Lattice array. Acoustic conditions are... wrong.",
      "Hydrophones are reporting signals that predate our arrival.",
    ],
    enemies: [
      { type: "submarine", label: "Lattice Sentinel", depth: "deep", behavior: "patrol", speed: 1.25, hp: 3, spawnMin: 30, spawnMax: 85 },
      { type: "submarine", label: "Wire Ghost", depth: "abyss", behavior: "patrol", speed: 1.1, hp: 3, spawnMin: 40, spawnMax: 100 },
      { type: "echo-hunter", label: "Echo-Hunter Beta", depth: "deep", behavior: "drift", speed: 0, hp: 1, spawnMin: 55, spawnMax: 110 },
      { type: "mimic", label: "False Return", depth: "deep", behavior: "drift", speed: 0.5, hp: 99, spawnMin: 35, spawnMax: 90 },
      { type: "boat", label: "Monitor Pale-28", depth: "surface", behavior: "surface-run", speed: 1.4, hp: 1, spawnMin: 35, spawnMax: 80 },
    ],
    obstacles: [
      { label: "Cable Array", depth: "deep", spawnMin: 15, spawnMax: 60 },
      { label: "Hydrophone Mast", depth: "periscope", spawnMin: 20, spawnMax: 70 },
      { label: "Junction Node", depth: "abyss", spawnMin: 25, spawnMax: 80 },
    ],
    requiredKills: { subs: 2, boats: 1 },
    extractionOffset: { x: TERRAIN_LANDMARKS.westCavern.x, y: TERRAIN_LANDMARKS.westCavern.y },
    monsterPresence: "aggressive",
    corruptionGain: 20,
    baseSalvage: 200,
  },

  "november-7": {
    id: "november-7",
    tier: 4,
    name: "NOVEMBER-7",
    briefing: [
      "The blind spot. No Lattice coverage. No satellite relay.",
      "What the syndicate is protecting here is not military. It never was.",
    ],
    enemies: [
      { type: "submarine", label: "Final Vigil", depth: "deep", behavior: "patrol", speed: 1.3, hp: 3, spawnMin: 35, spawnMax: 90 },
      { type: "submarine", label: "Depth Sermon", depth: "abyss", behavior: "patrol", speed: 1.15, hp: 3, spawnMin: 40, spawnMax: 95 },
      { type: "submarine", label: "Mute Anchor", depth: "deep", behavior: "patrol", speed: 1.1, hp: 2, spawnMin: 50, spawnMax: 110 },
      { type: "boat", label: "Sentinel Pale-30", depth: "surface", behavior: "surface-run", speed: 1.45, hp: 1, spawnMin: 30, spawnMax: 75 },
    ],
    obstacles: [
      { label: "Stone Formation", depth: "abyss", spawnMin: 20, spawnMax: 70 },
      { label: "Anomalous Return", depth: "deep", spawnMin: 25, spawnMax: 80 },
      { label: "Magnetic Ridge", depth: "deep", spawnMin: 18, spawnMax: 65 },
    ],
    requiredKills: { subs: 2, boats: 1 },
    extractionOffset: { x: TERRAIN_LANDMARKS.northVault.x, y: TERRAIN_LANDMARKS.northVault.y },
    monsterPresence: "aggressive",
    corruptionGain: 22,
    baseSalvage: 220,
  },

  // ─── Tier 5: Boss ─────────────────────────────────────────────────────────

  "the-choir": {
    id: "the-choir",
    tier: 5,
    name: "The Choir",
    briefing: [
      "Final approach. The signal source is here.",
      "ORPHEUS has stopped translating. It says the words are not meant for us.",
    ],
    enemies: [
      { type: "submarine", label: "Last Wall", depth: "deep", behavior: "patrol", speed: 1.3, hp: 3, spawnMin: 40, spawnMax: 90 },
      { type: "the-choir", label: "Voice I", depth: "abyss", behavior: "stalk", speed: 1.3, hp: 2, spawnMin: 50, spawnMax: 100 },
      { type: "the-choir", label: "Voice II", depth: "deep", behavior: "stalk", speed: 1.3, hp: 2, spawnMin: 55, spawnMax: 110 },
      { type: "the-choir", label: "Voice III", depth: "abyss", behavior: "stalk", speed: 1.3, hp: 2, spawnMin: 60, spawnMax: 120 },
      { type: "the-choir", label: "Voice IV", depth: "deep", behavior: "stalk", speed: 1.3, hp: 2, spawnMin: 65, spawnMax: 130 },
      { type: "boat", label: "Watch Boat Pale-Final", depth: "surface", behavior: "surface-run", speed: 1.45, hp: 1, spawnMin: 35, spawnMax: 80 },
    ],
    obstacles: [
      { label: "Resonance Column", depth: "abyss", spawnMin: 20, spawnMax: 70 },
      { label: "Bone Ridge", depth: "deep", spawnMin: 25, spawnMax: 80 },
      { label: "Calcified Mass", depth: "abyss", spawnMin: 15, spawnMax: 60 },
      { label: "Signal Source", depth: "abyss", spawnMin: 30, spawnMax: 85 },
    ],
    requiredKills: { subs: 1, boats: 1 },
    extractionOffset: { x: TERRAIN_LANDMARKS.swGrotto.x, y: TERRAIN_LANDMARKS.swGrotto.y },
    monsterPresence: "aggressive",
    corruptionGain: 20,
    baseSalvage: 250,
  },
};

// ─── Zone Graph ──────────────────────────────────────────────────────────────

export const ZONE_GRAPH: ZoneGraph = {
  start: "tutorial-guided",
  edges: {
    "tutorial-guided": ["tutorial-supervised"],
    "tutorial-supervised": ["patrol"],
    "training-ops": ["patrol"],
    "patrol": ["deep-recon"],
    "deep-recon": ["convoy-route", "the-trench", "silent-corridor"],
    "convoy-route": ["the-shelf", "graveyard-drift", "pressure-front"],
    "the-trench": ["the-shelf", "graveyard-drift", "pressure-front"],
    "silent-corridor": ["the-shelf", "graveyard-drift", "pressure-front"],
    "the-shelf": ["the-lattice", "november-7"],
    "graveyard-drift": ["the-lattice", "november-7"],
    "pressure-front": ["the-lattice", "november-7"],
    "the-lattice": ["the-choir"],
    "november-7": ["the-choir"],
    "the-choir": [],
  },
  finalZone: "the-choir",
};

export function getZoneTemplate(id: string): ZoneTemplate {
  const zone = ZONE_TEMPLATES[id];
  if (!zone) throw new Error(`Unknown zone: ${id}`);
  return zone;
}

export function getAvailableNextZones(graph: ZoneGraph, currentZoneId: string): string[] {
  return graph.edges[currentZoneId] ?? [];
}
