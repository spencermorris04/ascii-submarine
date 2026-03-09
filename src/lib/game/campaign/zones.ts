import type { MissionFamilyConfig, ZoneGraph, ZoneTemplate } from "../types";
import { TERRAIN_LANDMARKS } from "../terrain";

// ─── Zone Templates ──────────────────────────────────────────────────────────
//
// Tiers:
//   1 (zones 1-2):  Linear, military ops
//   2 (zones 3-4):  Branching, military + early weirdness
//   3 (zones 5-6):  Branching, transitional to horror
//   4 (zone 7):     Branching, full horror
//   5 (zone 8):     Linear, boss (The Choir)

export const ZONE_TEMPLATES: Record<string, ZoneTemplate> = {
  // ─── Tier 1: Linear Military ──────────────────────────────────────────────

  "patrol": {
    id: "patrol",
    tier: 1,
    name: "North Patrol",
    briefing: [
      "Standard search-and-destroy. Two syndicate submarines and a relay boat operating in sector ECHO-4.",
      "Eliminate all targets, then break for the extraction corridor.",
      "This is a clean military operation. ORPHEUS will log every kill for fleet intelligence.",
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
    familyConfig: { family: "patrol-hunt" },
    debriefNarrative: {
      "clean-extraction": [
        "All targets neutralized. Extraction corridor secured without pursuit.",
        "ORPHEUS notes: textbook prosecution. Fleet intelligence will cite this run.",
      ],
      "compromised-extraction": [
        "Targets down, but the network saw us leave. They will adjust their patrols.",
        "ORPHEUS notes: the job is done, but you taught them something about how we hunt.",
      ],
      "destroyed": [
        "Hull breach in sector ECHO-4. No recovery signal detected.",
        "ORPHEUS final log: the captain fought well. The ocean fought better.",
      ],
      "depleted": [
        "Battery collapse during patrol. Drift trajectory into hostile waters.",
        "ORPHEUS final log: the boat went quiet the way it was supposed to. Just too early.",
      ],
    },
    routeHint: "Standard combat patrol. Good salvage, manageable risk.",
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
    familyConfig: { family: "patrol-hunt" },
    routeHint: "Heavier patrol zone. More targets, more risk.",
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
      { type: "frigate", label: "Pale Spear FFG-3", depth: "surface", behavior: "patrol", speed: 1.7, hp: 3, spawnMin: 50, spawnMax: 110 },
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
    familyConfig: { family: "patrol-hunt" },
    routeHint: "Heavy surface traffic. Good salvage from relay boats.",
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
    familyConfig: { family: "patrol-hunt" },
    routeHint: "Deep operations. High corruption risk, tough enemies. Something lives down there.",
  },

  "silent-corridor": {
    id: "silent-corridor",
    tier: 2,
    name: "Silent Corridor",
    briefing: [
      "Stealth transit through a narrow patrol corridor. The mission is passage, not prosecution.",
      "Three submarines operate overlapping search patterns. Every ping, every kill, every noise spike feeds the network.",
      "Network alert above 65 triggers corridor lockdown — all contacts converge on your last known position.",
      "Kills are optional. Each one earns salvage but adds +12 to network alert. Choose carefully.",
    ],
    enemies: [
      { type: "submarine", label: "Ash Whisper", depth: "deep", behavior: "patrol", speed: 1.15, hp: 2, spawnMin: 30, spawnMax: 80 },
      { type: "ambush-sub", label: "Cold Lattice", depth: "deep", behavior: "patrol", speed: 1.1, hp: 2, spawnMin: 40, spawnMax: 95 },
      { type: "submarine", label: "Iron Hymn", depth: "abyss", behavior: "patrol", speed: 1.0, hp: 2, spawnMin: 50, spawnMax: 110 },
      { type: "boat", label: "Listening Post Pale-18", depth: "surface", behavior: "surface-run", speed: 1.2, hp: 1, spawnMin: 35, spawnMax: 85 },
    ],
    obstacles: [
      { label: "Mine Chain", depth: "deep", spawnMin: 15, spawnMax: 55 },
      { label: "Sensor Buoy", depth: "periscope", spawnMin: 20, spawnMax: 70 },
      { label: "Cable Tangle", depth: "deep", spawnMin: 25, spawnMax: 75 },
      { label: "Wreck Heap", depth: "abyss", spawnMin: 30, spawnMax: 85 },
    ],
    requiredKills: { subs: 0, boats: 0 },
    extractionOffset: { x: TERRAIN_LANDMARKS.northVault.x, y: TERRAIN_LANDMARKS.northVault.y },
    monsterPresence: "distant",
    corruptionGain: 3,
    baseSalvage: 150,
    familyConfig: {
      family: "silent-transit",
      alertCeiling: 65,
      killAlertPenalty: 12,
    },
    debriefNarrative: {
      "ghost-extraction": [
        "Transit complete. The corridor never knew we were there.",
        "ORPHEUS notes: zero network footprint. The enemy will patrol this sector tomorrow as if nothing changed.",
        "This is what silence buys — not just survival, but the option to come back.",
      ],
      "detected-extraction": [
        "We made the far side, but the network tracked our passage.",
        "ORPHEUS notes: the corridor is burned. Future transits through this sector will face heavier patrols.",
        "The crew is alive. That counts. But the enemy learned something today.",
      ],
      "destroyed": [
        "Hull failure in the corridor. The patrol net closed before we could reach open water.",
        "ORPHEUS final log: the captain chose to fight in a place built for ghosts.",
      ],
      "depleted": [
        "Battery failure mid-transit. The corridor swallowed us whole.",
        "ORPHEUS final log: silence requires power. We had neither in the end.",
      ],
    },
    routeHint: "Stealth transit. Low salvage unless you risk kills. Network alert is the real enemy.",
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
      { type: "noisemaker-sub", label: "Pale Witness", depth: "deep", behavior: "patrol", speed: 1.2, hp: 3, spawnMin: 35, spawnMax: 90 },
      { type: "submarine", label: "Hull 7", depth: "abyss", behavior: "patrol", speed: 1.0, hp: 2, spawnMin: 50, spawnMax: 110 },
      { type: "hunter-killer", label: "Pale Reaper HK-11", depth: "surface", behavior: "patrol", speed: 1.5, hp: 3, spawnMin: 40, spawnMax: 100 },
      { type: "echo-hunter", label: "Echo-Hunter Alpha", depth: "deep", behavior: "drift", speed: 0, hp: 1, spawnMin: 60, spawnMax: 120 },
      { type: "barnacle-swarm", label: "Shelf Barnacles", depth: "deep", behavior: "drift", speed: 0, hp: 99, spawnMin: 45, spawnMax: 95 },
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
    familyConfig: { family: "patrol-hunt" },
    routeHint: "Degraded sonar. Echo-hunters and barnacles. Crew safety is not guaranteed.",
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
    familyConfig: { family: "patrol-hunt" },
    routeHint: "Ship graveyard. Mimics on sonar. Trust nothing that looks familiar.",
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
      { type: "ambush-sub", label: "Abyss Warden", depth: "abyss", behavior: "patrol", speed: 1.0, hp: 3, spawnMin: 40, spawnMax: 100 },
      { type: "submarine", label: "Null Bearing", depth: "deep", behavior: "patrol", speed: 1.15, hp: 2, spawnMin: 35, spawnMax: 90 },
      { type: "frigate", label: "Pale Edge FFG-9", depth: "surface", behavior: "patrol", speed: 1.65, hp: 3, spawnMin: 45, spawnMax: 100 },
      { type: "depth-worm", label: "Pressure Worm", depth: "abyss", behavior: "stalk", speed: 1.2, hp: 3, spawnMin: 70, spawnMax: 130 },
      { type: "barnacle-swarm", label: "Deep Barnacles", depth: "abyss", behavior: "drift", speed: 0, hp: 99, spawnMin: 50, spawnMax: 100 },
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
    familyConfig: { family: "patrol-hunt" },
    routeHint: "Crush depth operations. The pressure worm hunts here. High salvage if you survive.",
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
      { type: "noisemaker-sub", label: "Lattice Sentinel", depth: "deep", behavior: "patrol", speed: 1.25, hp: 3, spawnMin: 30, spawnMax: 85 },
      { type: "ambush-sub", label: "Wire Ghost", depth: "abyss", behavior: "patrol", speed: 1.1, hp: 3, spawnMin: 40, spawnMax: 100 },
      { type: "hunter-killer", label: "Lattice Watcher HK-4", depth: "surface", behavior: "patrol", speed: 1.55, hp: 3, spawnMin: 45, spawnMax: 95 },
      { type: "echo-hunter", label: "Echo-Hunter Beta", depth: "deep", behavior: "drift", speed: 0, hp: 1, spawnMin: 55, spawnMax: 110 },
      { type: "mimic", label: "False Return", depth: "deep", behavior: "drift", speed: 0.5, hp: 99, spawnMin: 35, spawnMax: 90 },
      { type: "barnacle-swarm", label: "Lattice Barnacles", depth: "deep", behavior: "drift", speed: 0, hp: 99, spawnMin: 50, spawnMax: 100 },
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
    familyConfig: { family: "patrol-hunt" },
    routeHint: "The Lattice array. Acoustic conditions are wrong. High corruption, high intel value.",
  },

  "november-7": {
    id: "november-7",
    tier: 4,
    name: "NOVEMBER-7",
    briefing: [
      "The blind spot. No Lattice coverage. No satellite relay.",
      "What the syndicate is protecting here is not military. It never was.",
      "NOVEMBER-7 went dark fourteen months ago. Her black box is still transmitting — faintly, on a frequency that should not exist.",
      "Reach the wreck site. Hold position while ORPHEUS retrieves the recording. Then get out before whatever answered the signal arrives.",
      "The recovery will take time. The longer you hold, the more ORPHEUS recovers — and the more attention you draw.",
    ],
    enemies: [
      { type: "submarine", label: "Final Vigil", depth: "deep", behavior: "patrol", speed: 1.3, hp: 3, spawnMin: 35, spawnMax: 90 },
      { type: "noisemaker-sub", label: "Depth Sermon", depth: "abyss", behavior: "patrol", speed: 1.15, hp: 3, spawnMin: 40, spawnMax: 95 },
      { type: "ambush-sub", label: "Mute Anchor", depth: "deep", behavior: "patrol", speed: 1.1, hp: 2, spawnMin: 50, spawnMax: 110 },
      { type: "frigate", label: "Pale Blade FFG-12", depth: "surface", behavior: "patrol", speed: 1.7, hp: 3, spawnMin: 40, spawnMax: 85 },
      { type: "leviathan", label: "The Deep One", depth: "abyss", behavior: "stalk", speed: 0.8, hp: 99, spawnMin: 60, spawnMax: 120 },
      { type: "boat", label: "Sentinel Pale-30", depth: "surface", behavior: "surface-run", speed: 1.45, hp: 1, spawnMin: 30, spawnMax: 75 },
    ],
    obstacles: [
      { label: "Stone Formation", depth: "abyss", spawnMin: 20, spawnMax: 70 },
      { label: "Anomalous Return", depth: "deep", spawnMin: 25, spawnMax: 80 },
      { label: "Magnetic Ridge", depth: "deep", spawnMin: 18, spawnMax: 65 },
    ],
    requiredKills: { subs: 0, boats: 0 },
    extractionOffset: { x: TERRAIN_LANDMARKS.northVault.x, y: TERRAIN_LANDMARKS.northVault.y },
    monsterPresence: "aggressive",
    corruptionGain: 22,
    baseSalvage: 220,
    familyConfig: {
      family: "recovery",
      recoverySite: { x: TERRAIN_LANDMARKS.deadEnd.x, y: TERRAIN_LANDMARKS.deadEnd.y },
      recoveryHoldTicks: 40,
      recoveryCorruptionPerTick: 0.4,
      recoveryNarrative: [
        "ORPHEUS is receiving. Signal is fragmented — pre-war encryption, but the cadence is wrong.",
        "The black box is not recording what happened to NOVEMBER-7. It is recording what NOVEMBER-7 found.",
        "Twenty percent recovered. The data contains acoustic signatures that do not match any known vessel class.",
        "Forty percent. ORPHEUS has gone quiet. When asked, it says: 'I am reading something that was written for me.'",
        "Sixty percent. The crew can hear it now — a low vibration through the hull. Not mechanical. Biological.",
        "Eighty percent. ORPHEUS says the recording predates NOVEMBER-7 by centuries. That is not possible.",
        "Ninety percent. The signal is changing. It knows we are listening.",
        "Recovery complete. ORPHEUS has sealed the data. It will not say what the last ten percent contains.",
      ],
    },
    debriefNarrative: {
      "artifact-secured": [
        "NOVEMBER-7's black box recovered. Full data extraction confirmed.",
        "ORPHEUS has classified the contents. Clearance level: DOES NOT EXIST.",
        "The recording changes everything we thought we knew about the Lattice. It was not built by the syndicate.",
        "Corruption spike during recovery: expected. What was not expected is that ORPHEUS asked to keep a copy.",
      ],
      "artifact-lost": [
        "We reached extraction, but the recovery was incomplete.",
        "ORPHEUS retained partial data — enough to know that NOVEMBER-7 found something, but not what.",
        "The crew is alive. The mystery is not. We left answers on the ocean floor.",
      ],
      "clean-extraction": [
        "Recovery zone reached but NOVEMBER-7's black box was not retrieved.",
        "ORPHEUS notes: the captain chose survival over intelligence. A defensible choice.",
      ],
      "compromised-extraction": [
        "Extraction under pursuit. No recovery attempted.",
        "ORPHEUS notes: the mission objective was abandoned. The data remains at depth, transmitting to no one.",
      ],
      "destroyed": [
        "Hull failure at the NOVEMBER-7 site. Two submarines now rest in the blind spot.",
        "ORPHEUS final log: we came to recover a ghost and became one instead.",
      ],
      "consumed": [
        "Contact lost at NOVEMBER-7. The Deep One was waiting.",
        "ORPHEUS final log: the recording was a lure. We answered it the way NOVEMBER-7 did.",
      ],
    },
    routeHint: "Recovery mission. High corruption cost, but the data changes the endgame. The Deep One is here.",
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
      { type: "leviathan", label: "The Watcher", depth: "abyss", behavior: "stalk", speed: 0.8, hp: 99, spawnMin: 55, spawnMax: 110 },
      { type: "barnacle-swarm", label: "Choir Barnacles", depth: "deep", behavior: "drift", speed: 0, hp: 99, spawnMin: 45, spawnMax: 90 },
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
    familyConfig: { family: "patrol-hunt" },
    routeHint: "Final approach. The signal source. No route back.",
  },
};

// ─── Zone Graph ──────────────────────────────────────────────────────────────

export const ZONE_GRAPH: ZoneGraph = {
  start: "patrol",
  edges: {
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
