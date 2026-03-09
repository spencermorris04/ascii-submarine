import type { GameAction, GameState, Loadout, UnlockRecord, ZoneTemplate } from "./types";

export interface GameEngineCreateOptions {
  seed?: number;
  unlocks?: UnlockRecord;
  zone?: ZoneTemplate;
  loadout?: Loadout;
}

export interface GameEngineMechanic {
  id: string;
  label: string;
  description: string;
  actionTypes: ReadonlyArray<GameAction["type"]> | "all";
  tags?: readonly string[];
}

export interface GameEngineDispatchHookInput {
  state: GameState;
  action: GameAction;
}

export interface GameEngineDispatchHookResult {
  state?: GameState;
  action?: GameAction;
}

export interface GameEngineAfterDispatchInput {
  previousState: GameState;
  state: GameState;
  action: GameAction;
}

export interface GameEnginePlugin {
  id: string;
  beforeDispatch?(input: GameEngineDispatchHookInput): GameEngineDispatchHookResult | void;
  afterDispatch?(input: GameEngineAfterDispatchInput): GameState | void;
}

export interface GameScenarioStep {
  label?: string;
  action?: GameAction;
  command?: string;
  ticks?: number;
  mutate?: (state: GameState) => void;
  assert?: (state: GameState) => void;
}

export interface GameScenarioSnapshot {
  label: string;
  action: GameAction;
  state: GameState;
}

export interface GameScenarioConfig extends GameEngineCreateOptions {
  initialState?: GameState;
  setup?: (state: GameState) => void;
  steps: readonly GameScenarioStep[];
}

export interface GameScenarioResult {
  initialState: GameState;
  finalState: GameState;
  history: GameScenarioSnapshot[];
}

interface GameEngineDefinition {
  createState: (options?: GameEngineCreateOptions) => GameState;
  reduce: (state: GameState, action: GameAction) => GameState;
  mechanics?: readonly GameEngineMechanic[];
  plugins?: readonly GameEnginePlugin[];
}

export interface GameEngine {
  readonly mechanics: readonly GameEngineMechanic[];
  readonly plugins: readonly GameEnginePlugin[];
  createState(options?: GameEngineCreateOptions): GameState;
  dispatch(state: GameState, action: GameAction): GameState;
  dispatchMany(state: GameState, actions: Iterable<GameAction>): GameState;
  tick(state: GameState, ticks?: number): GameState;
  command(state: GameState, input: string): GameState;
  runScenario(config: GameScenarioConfig): GameScenarioResult;
  extend(...plugins: GameEnginePlugin[]): GameEngine;
}

function runBeforeDispatchHooks(
  plugins: readonly GameEnginePlugin[],
  state: GameState,
  action: GameAction,
) {
  let workingState = state;
  let workingAction = action;

  for (const plugin of plugins) {
    const result = plugin.beforeDispatch?.({ state: workingState, action: workingAction });
    if (!result) {
      continue;
    }
    if (result.state) {
      workingState = result.state;
    }
    if (result.action) {
      workingAction = result.action;
    }
  }

  return { state: workingState, action: workingAction };
}

function runAfterDispatchHooks(
  plugins: readonly GameEnginePlugin[],
  previousState: GameState,
  state: GameState,
  action: GameAction,
) {
  let nextState = state;

  for (const plugin of plugins) {
    const result = plugin.afterDispatch?.({
      previousState,
      state: nextState,
      action,
    });
    if (result) {
      nextState = result;
    }
  }

  return nextState;
}

function cloneState(state: GameState) {
  return structuredClone(state) as GameState;
}

export function createGameEngine(definition: GameEngineDefinition): GameEngine {
  const mechanics = definition.mechanics ?? [];
  const plugins = definition.plugins ?? [];

  const engine: GameEngine = {
    mechanics,
    plugins,
    createState(options = {}) {
      return definition.createState(options);
    },
    dispatch(state, action) {
      const prepared = runBeforeDispatchHooks(plugins, state, action);
      const nextState = definition.reduce(prepared.state, prepared.action);
      return runAfterDispatchHooks(plugins, prepared.state, nextState, prepared.action);
    },
    dispatchMany(state, actions) {
      let nextState = state;
      for (const action of actions) {
        nextState = engine.dispatch(nextState, action);
      }
      return nextState;
    },
    tick(state, ticks = 1) {
      let nextState = state;
      for (let i = 0; i < ticks; i += 1) {
        nextState = engine.dispatch(nextState, { type: "TICK" });
        if (nextState.phase === "complete" || nextState.phase === "failed") {
          break;
        }
      }
      return nextState;
    },
    command(state, input) {
      return engine.dispatch(state, { type: "TERMINAL_INPUT", input });
    },
    runScenario(config) {
      const startingState = config.initialState
        ? cloneState(config.initialState)
        : engine.createState({
            seed: config.seed,
            unlocks: config.unlocks,
            zone: config.zone,
            loadout: config.loadout,
          });

      config.setup?.(startingState);

      const initialState = cloneState(startingState);
      const history: GameScenarioSnapshot[] = [];
      let nextState = startingState;

      for (const step of config.steps) {
        if (step.mutate) {
          step.mutate(nextState);
        }

        if (step.command) {
          nextState = engine.command(nextState, step.command);
          history.push({
            label: step.label ?? `command:${step.command}`,
            action: { type: "TERMINAL_INPUT", input: step.command },
            state: cloneState(nextState),
          });
        }

        if (step.action) {
          nextState = engine.dispatch(nextState, step.action);
          history.push({
            label: step.label ?? step.action.type,
            action: step.action,
            state: cloneState(nextState),
          });
        }

        if (step.ticks && step.ticks > 0) {
          for (let i = 0; i < step.ticks; i += 1) {
            nextState = engine.dispatch(nextState, { type: "TICK" });
            history.push({
              label: step.label ? `${step.label}#${i + 1}` : `tick#${history.length + 1}`,
              action: { type: "TICK" },
              state: cloneState(nextState),
            });
            if (nextState.phase === "complete" || nextState.phase === "failed") {
              break;
            }
          }
        }

        step.assert?.(nextState);

        if (nextState.phase === "complete" || nextState.phase === "failed") {
          continue;
        }
      }

      return {
        initialState,
        finalState: nextState,
        history,
      };
    },
    extend(...extraPlugins) {
      return createGameEngine({
        ...definition,
        mechanics,
        plugins: [...plugins, ...extraPlugins],
      });
    },
  };

  return engine;
}

export const CORE_GAME_MECHANICS: readonly GameEngineMechanic[] = [
  {
    id: "mission-bootstrap",
    label: "Mission Bootstrap",
    description: "Seeds a mission, instantiates contacts, applies loadout modifiers, and prepares transcript state.",
    actionTypes: ["RESTART", "LOAD_UNLOCKS", "SET_MUTED"],
    tags: ["setup", "meta"],
  },
  {
    id: "navigation-and-propulsion",
    label: "Navigation And Propulsion",
    description: "Processes heading, speed, depth changes, quiet running, bottom-sitting, and emergency ship handling.",
    actionTypes: ["TURN", "SET_SPEED", "STEP_DEPTH", "SET_DEPTH", "QUIET", "BOTTOM_SIT", "EMERGENCY_BLOW", "KNUCKLE_TURN"],
    tags: ["player", "movement"],
  },
  {
    id: "sensors-and-fire-control",
    label: "Sensors And Fire Control",
    description: "Runs pinging, contact visibility, targeting, lock solutions, torpedo fire, passive sonar, and noisemakers.",
    actionTypes: ["PING", "LOCK_TARGET", "FIRE", "SET_VIEW", "TOGGLE_PASSIVE_SONAR", "FIRE_NOISEMAKER"],
    tags: ["combat", "sensors"],
  },
  {
    id: "crew-operations",
    label: "Crew Operations",
    description: "Handles crew assignments, dilemmas, watch efficiency, and comms interactions that feed the tactical loop.",
    actionTypes: ["REASSIGN_CREW", "RESOLVE_DILEMMA", "CREW_COMMS_START", "CREW_COMMS_RESPOND"],
    tags: ["crew", "operations"],
  },
  {
    id: "terminal-and-dialogue",
    label: "Terminal And Dialogue",
    description: "Routes player terminal input through dialogue parsing, tutorial guidance, narrative responses, and command execution.",
    actionTypes: ["TERMINAL_INPUT", "SET_SESSION_FLAG", "UNLOCK_LORE"],
    tags: ["ux", "narrative"],
  },
  {
    id: "tick-simulation",
    label: "Tick Simulation",
    description: "Advances movement, AI, hunt pressure, hazards, ambient systems, resource drains, mission progress, and endings.",
    actionTypes: ["TICK"],
    tags: ["simulation", "loop"],
  },
  {
    id: "decoys-and-countermeasures",
    label: "Decoys And Countermeasures",
    description: "Deploys decoys and noise clouds that alter target selection, pursuit pressure, and projectile outcomes.",
    actionTypes: ["DEPLOY_DECOY", "FIRE_NOISEMAKER"],
    tags: ["combat", "defense"],
  },
];
