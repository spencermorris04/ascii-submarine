# Game Engine Runtime

The tactical game now runs through [`src/lib/game/engine.ts`](../src/lib/game/engine.ts) via the exported `gameEngine` runtime.

## Core API

```ts
import { gameEngine } from "@/lib/game/engine";

const state = gameEngine.createState({ seed: 42 });
const next = gameEngine.dispatch(state, { type: "PING" });
const later = gameEngine.tick(next, 20);
```

## Scripted scenarios

Use `runScenario` for fast mechanic iteration and deterministic tests.

```ts
const result = gameEngine.runScenario({
  seed: 42,
  setup(state) {
    state.player.noise = 60;
  },
  steps: [
    { command: "ping" },
    { action: { type: "LOCK_TARGET" } },
    { ticks: 6 },
  ],
});
```

Each history entry stores the action label and a cloned state snapshot, which makes replay assertions straightforward in Vitest.

## Mechanic catalog

`gameEngine.mechanics` exposes the current simulation domains:

- mission bootstrap
- navigation and propulsion
- sensors and fire control
- crew operations
- terminal and dialogue
- tick simulation
- decoys and countermeasures

Use this catalog as the stable place to register new systems and keep mechanic ownership explicit.

## Extension hooks

Use `gameEngine.extend(...)` to attach experiments, telemetry, balance tweaks, or test-only modifiers around the base reducer.

```ts
const instrumented = gameEngine.extend({
  id: "ping-audit",
  afterDispatch({ state, action }) {
    if (action.type !== "PING") return;
    const next = structuredClone(state);
    next.sessionFlags["plugin:ping-audit"] = true;
    return next;
  },
});
```
