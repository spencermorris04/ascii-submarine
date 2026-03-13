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
  // ─── Tier 0: Tutorial ───────────────────────────────────────────────────

  "training-ops": {
    id: "training-ops",
    tier: 0,
    name: "Training Ops",
    briefing: [
      "Welcome aboard, Captain. This is ORPHEUS — your tactical AI.",
      "Your mission: locate and destroy one syndicate submarine, then reach the extraction point.",
      "Use A/D to turn, 1-2-3 for speed (silent/standard/flank). Press SPACE to ping — it reveals contacts but also reveals you.",
      "When you see a contact, press L to lock, then F to fire a torpedo. Use Q for quiet running to reduce your noise signature.",
      "Use [ and ] to change depth. Staying deep gives better sonar, but costs more battery. Watch your hull, battery, and noise gauges.",
      "ORPHEUS will guide you. Good hunting.",
    ],
    enemies: [
      { type: "submarine", label: "Training Target", depth: "deep", behavior: "patrol", speed: 0.7, hp: 1, spawnMin: 35, spawnMax: 55 },
    ],
    obstacles: [
      { label: "Rock Outcrop", depth: "deep", spawnMin: 20, spawnMax: 60 },
    ],
    requiredKills: { subs: 1, boats: 0 },
    extractionOffset: { x: TERRAIN_LANDMARKS.extractionBay.x, y: TERRAIN_LANDMARKS.extractionBay.y },
    monsterPresence: "none",
    corruptionGain: 0,
    baseSalvage: 60,
    familyConfig: { family: "patrol-hunt" },
    debriefNarrative: {
      "clean-extraction": [
        "Target neutralized. Clean extraction confirmed.",
        "ORPHEUS notes: solid first outing, Captain. The fleet needs officers who listen to their sonar.",
        "The real patrols will be harder — more contacts, less room to manoeuvre. But the basics are the same: ping, lock, fire, extract.",
      ],
      "compromised-extraction": [
        "Target down, but you were tracked leaving the zone.",
        "ORPHEUS notes: stealth matters. Every ping you send tells the enemy where you are. Use quiet running (Q) between engagements.",
        "Next time, try to reach extraction before the network builds a picture of your boat.",
      ],
      "destroyed": [
        "Hull breach during training operations.",
        "ORPHEUS analysis: review your approach. Common causes of loss:",
        "• Taking damage from depth charges — change depth or go quiet when a destroyer closes in.",
        "• Running out of battery — use silent speed (1) when you can. Flank speed (3) drains battery fast.",
        "• Getting too close to contacts — use ping (SPACE) to find them at range, then lock (L) and fire (F) from a distance.",
      ],
      "depleted": [
        "Battery failure during training patrol.",
        "ORPHEUS analysis: battery management is survival. Silent speed (1) drains the least. Flank speed (3) burns battery fast.",
        "Use standard speed (2) for transit. Save silent for stealth approaches and quiet running (Q) near contacts.",
      ],
    },
    routeHint: "Training patrol. One target. ORPHEUS will walk you through the basics.",
  },

  "tutorial-supervised": {
    id: "tutorial-supervised",
    tier: 0,
    name: "Supervised Exercise",
    briefing: [
      "Second training sortie. ORPHEUS is stepping back to evaluate your judgment under pressure.",
      "Three hostiles are operating in the exercise box. Clear them, then extract without letting the situation unravel.",
      "Expect fewer prompts. You are meant to remember the basics: ping, lock, fire, manage noise, and keep enough battery to get home.",
      "ORPHEUS will adapt the scenario to your performance. Clean fundamentals buy you a sharper test. Struggles buy you breathing room.",
    ],
    enemies: [
      { type: "submarine", label: "Exercise Contact Alpha", depth: "deep", behavior: "patrol", speed: 0.95, hp: 2, spawnMin: 35, spawnMax: 85 },
      { type: "submarine", label: "Exercise Contact Beta", depth: "abyss", behavior: "patrol", speed: 0.9, hp: 2, spawnMin: 55, spawnMax: 110 },
      { type: "boat", label: "Exercise Relay Boat", depth: "surface", behavior: "surface-run", speed: 1.2, hp: 1, spawnMin: 40, spawnMax: 90 },
    ],
    obstacles: [
      { label: "Training Reef", depth: "deep", spawnMin: 18, spawnMax: 70 },
      { label: "Collapsed Buoy Net", depth: "periscope", spawnMin: 24, spawnMax: 80 },
      { label: "Basalt Shelf", depth: "abyss", spawnMin: 30, spawnMax: 95 },
    ],
    requiredKills: { subs: 2, boats: 1 },
    extractionOffset: { x: TERRAIN_LANDMARKS.swGrotto.x, y: TERRAIN_LANDMARKS.swGrotto.y },
    monsterPresence: "none",
    corruptionGain: 0,
    baseSalvage: 0,
    familyConfig: { family: "patrol-hunt" },
    debriefNarrative: {
      "clean-extraction": [
        "Exercise box cleared. Extraction corridor reached without meaningful pursuit.",
        "ORPHEUS notes: the fundamentals held when the handrails came off. That is the point of training.",
        "You are cleared for live patrol operations.",
      ],
      "compromised-extraction": [
        "Targets neutralized, but the exercise degraded into a noisy withdrawal.",
        "ORPHEUS notes: mission success counts. So does how expensive it felt.",
        "Patrol command still signs off on deployment, with recommendations.",
      ],
      "destroyed": [
        "Hull failure during supervised exercise.",
        "ORPHEUS analysis: the basics were available. They just were not applied in time.",
      ],
      "depleted": [
        "Battery collapse during supervised exercise.",
        "ORPHEUS analysis: training ends where power planning ends.",
      ],
    },
    routeHint: "Required follow-up exercise. ORPHEUS intervenes only when you truly need it.",
  },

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
      "Continental shelf operations. A Lattice relay node has been located on the shelf edge.",
      "ORPHEUS needs you to hold position at the relay while it taps the data stream. Sonar conditions are degraded.",
      "Echo-hunters and barnacle swarms complicate the approach. The relay is guarded but not fortified.",
      "The longer you hold, the more ORPHEUS learns about Lattice network architecture — and the more the shelf notices you.",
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
    requiredKills: { subs: 0, boats: 0 },
    extractionOffset: { x: TERRAIN_LANDMARKS.deadEnd.x, y: TERRAIN_LANDMARKS.deadEnd.y },
    monsterPresence: "aggressive",
    corruptionGain: 12,
    baseSalvage: 160,
    familyConfig: {
      family: "recovery",
      recoverySite: { x: TERRAIN_LANDMARKS.westCavern.x, y: TERRAIN_LANDMARKS.westCavern.y },
      recoveryHoldTicks: 30,
      recoveryCorruptionPerTick: 0.3,
      recoveryNarrative: [
        "ORPHEUS is tapping the Lattice relay. Signal quality is poor — shelf interference.",
        "The relay node is transmitting to something deeper. ORPHEUS is tracing the routing.",
        "Twenty percent. The Lattice architecture is not what we expected. The nodes are biological.",
        "Forty percent. Echo-hunters are drawn to the tap. They can feel the data moving.",
        "Sixty percent. ORPHEUS has mapped three additional relay nodes. They form a pattern.",
        "Eighty percent. The pattern is a shape. ORPHEUS will not describe it.",
        "Recovery complete. ORPHEUS has the Lattice map. It says: 'The network is older than the war.'",
      ],
    },
    debriefNarrative: {
      "artifact-secured": [
        "Lattice relay data fully extracted. ORPHEUS has a map of the network architecture.",
        "The relay nodes are biological. The Lattice was not built — it grew.",
        "This changes the mission parameters for every operation below the thermocline.",
      ],
      "artifact-lost": [
        "Partial relay data recovered. Enough to know the Lattice exists, not enough to map it.",
        "ORPHEUS retained fragments. The picture is incomplete but the edges are disturbing.",
      ],
      "destroyed": [
        "Hull failure on the continental shelf. The echo-hunters found the tap before we finished.",
        "ORPHEUS final log: the Lattice protects its own infrastructure. We underestimated the shelf.",
      ],
      "consumed": [
        "Contact lost during relay extraction. The shelf barnacles converged on the tap point.",
        "ORPHEUS final log: the network defended itself. Not with weapons. With hunger.",
      ],
    },
    routeHint: "Recovery op: tap Lattice relay node. Degraded sonar, echo-hunters. Corruption scales with hold time.",
  },

  "graveyard-drift": {
    id: "graveyard-drift",
    tier: 3,
    name: "Graveyard Drift",
    briefing: [
      "Transit through a ship graveyard. Dozens of wrecks on the bottom — some from conflicts that never happened.",
      "The wrecks create a natural acoustic maze. Move through it without being pinned down.",
      "Mimics lurk among the hulls. Killing them reveals your position to the network — +10 alert per kill.",
      "Network alert above 55 triggers convergence. The graveyard becomes a cage.",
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
    requiredKills: { subs: 0, boats: 0 },
    extractionOffset: { x: TERRAIN_LANDMARKS.extractionBay.x, y: TERRAIN_LANDMARKS.extractionBay.y },
    monsterPresence: "active",
    corruptionGain: 14,
    baseSalvage: 170,
    familyConfig: {
      family: "silent-transit",
      alertCeiling: 55,
      killAlertPenalty: 10,
    },
    debriefNarrative: {
      "ghost-extraction": [
        "The graveyard never knew you were there. You passed through it like one more ghost among the hulls.",
        "ORPHEUS notes: the mimics did not trigger. The wrecks kept their silence. A perfect transit.",
      ],
      "detected-extraction": [
        "You made it through, but the graveyard network tracked your passage.",
        "ORPHEUS notes: the wrecks are listening now. The next boat through here will find the hulls watching.",
      ],
      "destroyed": [
        "Hull failure among the wrecks. The graveyard added another vessel to its inventory.",
        "ORPHEUS final log: the captain fought in a place where fighting draws attention from things that are not submarines.",
      ],
      "depleted": [
        "Battery failure in the drift. The boat settles among the wrecks it was trying to pass.",
        "ORPHEUS final log: the graveyard is patient. It always gets what it waits for.",
      ],
    },
    routeHint: "Stealth transit through wreck field. Mimics complicate sonar. Low alert ceiling.",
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
      "Four acoustic entities — the Voices — are generating the signal. They are not alive in any way we understand.",
      "Eliminate the syndicate holdouts, silence what you can, and reach extraction before the frequency rewrites your systems.",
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
    debriefNarrative: {
      "clean-extraction": [
        "The Choir is silent. The frequency has stopped.",
        "ORPHEUS re-engages translation. It says: 'They were not hostile. They were resonating.'",
        "What the signal was for, and who it was meant to reach, remains classified beyond ORPHEUS's clearance.",
      ],
      "compromised-extraction": [
        "Extraction under fire. The Choir's frequency is fading but the syndicate tracked our exit.",
        "ORPHEUS notes: the Voices stopped singing when we left. Not because we silenced them — because they were done.",
        "The frequency is now part of ORPHEUS's base code. It will not say how.",
      ],
      "destroyed": [
        "Hull failure at the signal source. The Choir was still singing when the hull gave.",
        "ORPHEUS final log: the frequency was never a weapon. It was a key. We were not the lock.",
      ],
      "consumed": [
        "Contact lost at the Choir site. The Watcher closed the circuit.",
        "ORPHEUS final log: the Voices needed a fifth. They chose us.",
      ],
      "depleted": [
        "Battery failure among the Voices. The boat drifts in harmonic resonance.",
        "ORPHEUS final log: the frequency sustained us longer than it should have. The battery did not fail. It was consumed.",
      ],
    },
    routeHint: "Final approach. The signal source. No route back.",
  },
};

// ─── Zone Graph ──────────────────────────────────────────────────────────────

export const ZONE_GRAPH: ZoneGraph = {
  start: "training-ops",
  edges: {
    "training-ops": ["tutorial-supervised"],
    "tutorial-supervised": ["patrol"],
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
