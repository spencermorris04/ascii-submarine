# ASCII Submarine

A deep-water tactical submarine simulation set in a near-future Cold War scenario, where procedural military operations meet quiet cosmic horror. Command your crew through sonar contacts, torpedo engagements, and the growing unease of what listens below 200 meters.

Built as a browser-based game with React, Next.js, and HTML5 Canvas.

## Setting

The year is 2031. NATO's Silent Lattice surveillance network has detected anomalous activity in Sector NOVEMBER-7, west of Iceland. The Boreal Syndicate — a splinter faction of defected naval officers — is protecting something on the ocean floor. Your orders are to hunt their submarines, evade their surface fleet, and avoid asking too many questions about what ORPHEUS-7 (your onboard AI) already seems to know.

## Gameplay

### Core Loop

You issue orders through a natural-language terminal. Ping sonar to reveal contacts. Lock torpedoes across bearing, range, depth, and signature. Manage your depth, speed, and battery while keeping your crew alive and sane.

### Depth Bands

| Depth | Range | Properties |
|-------|-------|------------|
| Surface | 0 m | High ambient noise, poor sonar |
| Periscope | 12 m | Balanced, visual periscope available |
| Deep | 80 m | Optimal sonar conditions |
| Abyss | 250+ m | Pressure damage, corruption buildup, *they* can hear you |

Crossing the thermocline between periscope and deep reduces detection confidence on existing contacts.

### Submarine Systems

- **Sonar** — Active pings reveal contacts but broadcast your position. Passive sonar listens silently.
- **Torpedoes** — Standard, heavy, guided, and noisemaker variants. Lock progression across four axes.
- **Speed** — Silent, Standard, and Flank modes. Faster means louder and hungrier on battery.
- **Hull** — Takes damage from depth charges, torpedoes, and crushing depth.
- **Battery** — Depleted battery ends the mission. Every system draws power.

### Crew

Ten crew members with individual stats, traits, fatigue, morale, and station assignments. Assign them to sonar, torpedo, helm, reactor, or sickbay — matched roles grant efficiency bonuses. Crew dilemmas present moral choices with lasting consequences. Exhausted or dead crew don't come back.

**Traits** include: steady, sharp-ears, cold-blooded, quiet-hands, deep-diver, faithful, haunted, veteran, nervous, loner.

### Corruption

Time spent in the abyss and proximity to deep-sea entities increases crew corruption. At high levels: crew become unreliable, UI elements glitch, ghost messages appear, and ORPHEUS starts saying things it shouldn't know. Multiple narrative endings branch from how much corruption you accumulate — or embrace.

### Campaign

Progress through 8 zones with persistent crew and salvage. Upgrade your loadout between missions: sonar range, hull plating, battery capacity, torpedo types. Mission types include:

- **Patrol-Hunt** — Kill targets with optional secondary objectives
- **Silent Transit** — Stealth runs with an alert ceiling
- **Recovery** — Hold position at artifact sites while managing crew exposure

### Enemies

- **Syndicate submarines** — Patrol boats, hunter-killers, leviathan-class
- **Surface fleet** — Destroyers, frigates, Pale Fleet relay vessels
- **The deep** — Echo-hunters, mimics, depth-worms, the Choir

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 16 |
| UI | React 19, CSS Modules |
| Language | TypeScript 5 |
| Rendering | HTML5 Canvas (radar, waterfall spectrogram, sonar camera) |
| Audio | Tone.js + Web Audio API (spatial panning, procedural synthesis) |
| Storage | Browser localStorage (unlocks, campaign progression) |
| Testing | Vitest |

## Getting Started

```bash
# Install dependencies
npm install

# Run development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Other Commands

```bash
npm run build    # Production build
npm start        # Serve production build
npm test         # Run tests
npm run lint     # Lint with ESLint
```

No environment variables or external services required. Everything runs in the browser.

## Project Structure

```
src/
  app/                  # Next.js pages and layout
  components/game/      # React components (game shell, radar, crew panel, etc.)
  lib/game/             # Core simulation
    engine.ts           # Game loop, physics, contact simulation
    dialogue.ts         # NLP command parser
    narrative.ts        # ORPHEUS dialogue and lore generation
    crew.ts             # Crew generation and station efficiency
    crew-events.ts      # Dilemmas and morale events
    audio-engine.ts     # Spatial audio and sound cues
    eldritch.ts         # Corruption visual effects
    terrain.ts          # Collision, thermal vents, hazards
    scenarios.ts        # Authored narrative beats per zone
    campaign/           # Zone definitions, loadout, codex, progression
docs/
  WORLD.md              # Setting bible
  LORE_FRAGMENTS.md     # In-universe sealed documents
```

## Architecture Notes

- Game state is managed via `useReducer` for deterministic updates
- Seeded PRNG ensures reproducible mission generation
- Canvas components handle real-time sonar, waterfall spectrogram, and tactical map rendering
- The dialogue system parses natural language into intents (action, query, follow-up) with context-aware ORPHEUS responses
- Scenario beats fire based on composite game-state conditions (phase, depth, hull %, corruption level)

## License

All rights reserved.
