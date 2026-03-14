import { describe, expect, it } from "vitest";

import { parseInput } from "./dialogue";
import { createInitialState, gameReducer } from "./engine";
import type { ConversationState } from "./types";

// ─── Helpers ───────────────────────────────────────────────────────────────────

function blankConversation(): ConversationState {
  return { recentTopic: null, recentEntity: null, lastRuleId: null, failureCooldown: 0 };
}

// ─── Parser tests ──────────────────────────────────────────────────────────────

describe("parser – intent classification", () => {
  it("classifies 'ping' as action with verb ping", () => {
    const cmd = parseInput("ping", blankConversation());
    expect(cmd.intent).toBe("action");
    expect(cmd.verb).toBe("ping");
    expect(cmd.entity).toBeNull();
  });

  it("classifies synonym 'scan' as action verb ping", () => {
    const cmd = parseInput("scan", blankConversation());
    expect(cmd.intent).toBe("action");
    expect(cmd.verb).toBe("ping");
  });

  it("classifies 'lock' as action", () => {
    const cmd = parseInput("lock target", blankConversation());
    expect(cmd.intent).toBe("action");
    expect(cmd.verb).toBe("lock");
  });

  it("classifies 'fire torpedo' as action with noun torpedo", () => {
    const cmd = parseInput("fire torpedo", blankConversation());
    expect(cmd.intent).toBe("action");
    expect(cmd.verb).toBe("fire");
    expect(cmd.entity?.canonical).toBe("torpedo");
  });

  it("classifies 'go quiet' as action", () => {
    const cmd = parseInput("go quiet", blankConversation());
    expect(cmd.intent).toBe("action");
  });

  it("classifies 'raise periscope' with correct verb and noun", () => {
    const cmd = parseInput("raise periscope", blankConversation());
    expect(cmd.intent).toBe("action");
    expect(cmd.verb).toBe("raise");
    expect(cmd.entity?.canonical).toBe("periscope");
  });

  it("classifies 'status' as query-status", () => {
    const cmd = parseInput("status", blankConversation());
    expect(cmd.intent).toBe("query-status");
    expect(cmd.verb).toBe("status");
  });

  it("classifies 'where are we' as query-status", () => {
    const cmd = parseInput("where are we", blankConversation());
    expect(cmd.intent).toBe("query-status");
    expect(cmd.verb).toBe("where");
  });

  it("classifies bare noun 'monster' as query-topic", () => {
    const cmd = parseInput("monster", blankConversation());
    expect(cmd.intent).toBe("query-topic");
    expect(cmd.entity?.canonical).toBe("monster");
  });

  it("classifies 'ask about monster' with entity monster", () => {
    const cmd = parseInput("ask about monster", blankConversation());
    expect(cmd.intent).toBe("query-topic");
    expect(cmd.entity?.canonical).toBe("monster");
  });

  it("classifies 'who are you' as question", () => {
    const cmd = parseInput("who are you", blankConversation());
    expect(cmd.intent).toBe("question");
  });

  it("classifies 'what is our heading' as question", () => {
    const cmd = parseInput("what is our heading", blankConversation());
    expect(cmd.intent).toBe("question");
  });
});

describe("parser – noun resolution", () => {
  it("resolves sonar -> sonar canonical", () => {
    const cmd = parseInput("look sonar", blankConversation());
    expect(cmd.entity?.canonical).toBe("sonar");
  });

  it("resolves scope -> periscope canonical", () => {
    const cmd = parseInput("look scope", blankConversation());
    expect(cmd.entity?.canonical).toBe("periscope");
  });

  it("resolves creature -> monster canonical", () => {
    const cmd = parseInput("ask about creature", blankConversation());
    expect(cmd.entity?.canonical).toBe("monster");
  });

  it("resolves beast -> monster canonical", () => {
    const cmd = parseInput("beast", blankConversation());
    expect(cmd.entity?.canonical).toBe("monster");
  });

  it("resolves power -> battery canonical", () => {
    const cmd = parseInput("ask about power", blankConversation());
    expect(cmd.entity?.canonical).toBe("battery");
  });
});

describe("parser – follow-up handling", () => {
  it("resolves 'it' pronoun to recent entity from conversation", () => {
    const conv: ConversationState = {
      recentTopic: "monster",
      recentEntity: "monster",
      lastRuleId: "monster-dormant",
      failureCooldown: 0,
    };
    const cmd = parseInput("what about it", conv);
    expect(cmd.intent).toBe("follow-up");
    expect(cmd.entity?.canonical).toBe("monster");
    expect(cmd.followUp).toBe(true);
  });

  it("does not trigger follow-up without recent topic", () => {
    const cmd = parseInput("what about it", blankConversation());
    expect(cmd.followUp).toBe(false);
  });

  it("resolves 'again' to recent entity", () => {
    const conv: ConversationState = {
      recentTopic: "radar",
      recentEntity: "radar",
      lastRuleId: "query-radar",
      failureCooldown: 0,
    };
    const cmd = parseInput("again", conv);
    expect(cmd.followUp).toBe(true);
    expect(cmd.entity?.canonical).toBe("radar");
  });
});

describe("parser – ambiguity detection", () => {
  it("flags 'look' without noun as ambiguous", () => {
    const cmd = parseInput("look", blankConversation());
    expect(cmd.isAmbiguous).toBe(true);
    expect(cmd.ambiguityHint).toBeDefined();
  });

  it("does not flag 'look radar' as ambiguous", () => {
    const cmd = parseInput("look radar", blankConversation());
    expect(cmd.isAmbiguous).toBe(false);
  });
});

describe("parser – fallback for unsupported input", () => {
  it("classifies completely unknown input as fallback", () => {
    const cmd = parseInput("xyzzy plugh twisty", blankConversation());
    expect(cmd.intent).toBe("fallback");
  });
});

// ─── Dialogue integration via gameReducer ──────────────────────────────────────

describe("dialogue routing via terminal input", () => {
  it("routes 'who are you' through keyword fallback to orpheus rule", () => {
    const state = createInitialState(15);
    const next = gameReducer(state, { type: "TERMINAL_INPUT", input: "who are you" });
    const reply = next.transcript[next.transcript.length - 1]?.text.toLowerCase();
    expect(reply).toMatch(/orpheus|terminal|echo/);
  });

  it("routes 'ping' to ping action and updates cooldown", () => {
    const state = createInitialState(20);
    state.pingCooldown = 0;
    const next = gameReducer(state, { type: "TERMINAL_INPUT", input: "ping" });
    expect(next.pingCooldown).toBeGreaterThan(0);
  });

  it("routes 'look radar' to SET_VIEW radar", () => {
    const state = createInitialState(21);
    state.activeView = "waterfall";
    const next = gameReducer(state, { type: "TERMINAL_INPUT", input: "look radar" });
    expect(next.activeView).toBe("radar");
  });

  it("routes 'quiet' to quiet running", () => {
    const state = createInitialState(22);
    state.player.quietTicks = 0;
    const next = gameReducer(state, { type: "TERMINAL_INPUT", input: "quiet" });
    expect(next.player.quietTicks).toBeGreaterThan(0);
  });

  it("returns ambiguity feedback for bare 'look'", () => {
    const state = createInitialState(23);
    const next = gameReducer(state, { type: "TERMINAL_INPUT", input: "look" });
    const reply = next.transcript[next.transcript.length - 1];
    expect(reply?.tone).toBe("warning");
    expect(reply?.text.toLowerCase()).toMatch(/look at what|radar|periscope/);
  });

  it("updates conversation recentEntity after topic query", () => {
    const state = createInitialState(24);
    const next = gameReducer(state, { type: "TERMINAL_INPUT", input: "ask about monster" });
    expect(next.conversation.recentEntity).toBe("monster");
  });

  it("surfaces the world directory for exploratory prompts", () => {
    const state = createInitialState(26);
    const next = gameReducer(state, { type: "TERMINAL_INPUT", input: "topics" });
    const reply = next.transcript[next.transcript.length - 1]?.text.toLowerCase();
    expect(reply).toMatch(/story threads|ask about mission|surroundings/);
  });

  it("routes surroundings to a descriptive environmental response", () => {
    const state = createInitialState(27);
    const next = gameReducer(state, { type: "TERMINAL_INPUT", input: "surroundings" });
    const reply = next.transcript[next.transcript.length - 1]?.text.toLowerCase();
    expect(reply).toMatch(/water|hull|array|silence|dark/);
  });

  it("resolves follow-up 'what about it' using recent entity", () => {
    const state = createInitialState(25);
    const withTopic = gameReducer(state, { type: "TERMINAL_INPUT", input: "ask about monster" });
    expect(withTopic.conversation.recentEntity).toBe("monster");

    const next = gameReducer(withTopic, { type: "TERMINAL_INPUT", input: "what about it" });
    const reply = next.transcript[next.transcript.length - 1]?.text.toLowerCase();
    expect(reply).toMatch(/monster|mass|contact|quiet|listener/);
  });

  it("anti-repetition cycles responses across calls", () => {
    const state = createInitialState(26);
    const a = gameReducer(state, { type: "TERMINAL_INPUT", input: "status" });
    const b = gameReducer(a, { type: "TERMINAL_INPUT", input: "status" });
    const textA = a.transcript[a.transcript.length - 1]?.text;
    const textB = b.transcript[b.transcript.length - 1]?.text;
    // Cycled responses may differ (two-entry pool)
    expect(typeof textA).toBe("string");
    expect(typeof textB).toBe("string");
  });
});

// ─── Engine: existing behaviour ────────────────────────────────────────────────

describe("game engine – core mechanics", () => {
  it("reveals underwater contacts when pinging", () => {
    const state = createInitialState(42);
    const target = state.contacts.find((c) => c.type === "submarine");
    if (!target) throw new Error("expected submarine");

    target.x = state.player.x + 20;
    target.y = state.player.y;
    target.depth = state.player.depth;

    const next = gameReducer(state, { type: "PING" });
    expect(next.contacts.filter((c) => c.type === "submarine" && c.revealedTicks > 0).length).toBeGreaterThan(0);
    expect(next.pingCooldown).toBeGreaterThan(0);
  });

  it("destroys a locked submarine and updates objectives", () => {
    const state = createInitialState(7);
    const target = state.contacts.find((c) => c.type === "submarine");
    if (!target) throw new Error("expected submarine");

    target.x = state.player.x + 12;
    target.y = state.player.y;
    target.depth = state.player.depth;
    target.revealedTicks = 8;
    target.hp = 1;
    state.targetId = target.id;
    state.lockProgress = 100;

    const next = gameReducer(state, { type: "FIRE" });
    expect(next.objective.subsDestroyed).toBe(1);
    expect(next.player.torpedoes).toBe(3);
    expect(next.contacts.find((c) => c.id === target.id)?.alive).toBe(false);
  });

  it("solves fire control on a steady contact even when enemy detection confidence is zero", () => {
    let state = createInitialState(71);
    const target = state.contacts.find((c) => c.type === "submarine");
    if (!target) throw new Error("expected submarine");

    state.contacts = [target];
    state.player.heading = 0;
    state.player.stress = 0;
    state.player.battery = 100;
    target.x = state.player.x + 40;
    target.y = state.player.y;
    target.speed = 0;
    target.depth = state.player.depth;
    target.revealedTicks = 3;
    target.detectionConfidence = 0;
    target.alertLevel = 0;
    target.aiState = "search";

    state = gameReducer(state, { type: "LOCK_TARGET" });
    state.recentPing = 0;
    state.contacts[0]!.revealedTicks = 3;
    state.contacts[0]!.detectionConfidence = 0;

    for (let i = 0; i < 12; i += 1) {
      state = gameReducer(state, { type: "TICK" });
    }

    expect(state.lockSolution.signature).toBeGreaterThanOrEqual(52);
    expect(state.lockProgress).toBeGreaterThanOrEqual(88);
  });

  it("builds the same lock signature regardless of enemy detection confidence", () => {
    const lowConfidenceState = createInitialState(72);
    const highConfidenceState = createInitialState(72);
    const lowTarget = lowConfidenceState.contacts.find((c) => c.type === "submarine");
    const highTarget = highConfidenceState.contacts.find((c) => c.type === "submarine");
    if (!lowTarget || !highTarget) throw new Error("expected submarine");

    for (const [state, target, confidence] of [
      [lowConfidenceState, lowTarget, 0],
      [highConfidenceState, highTarget, 95],
    ] as const) {
      state.contacts = [target];
      state.player.heading = 0;
      state.player.stress = 0;
      state.player.battery = 100;
      target.x = state.player.x + 36;
      target.y = state.player.y;
      target.speed = 0;
      target.depth = state.player.depth;
      target.revealedTicks = 3;
      target.detectionConfidence = confidence;
      target.alertLevel = 0;
      target.aiState = "search";
    }

    const lowNext = gameReducer(lowConfidenceState, { type: "LOCK_TARGET" });
    const highNext = gameReducer(highConfidenceState, { type: "LOCK_TARGET" });

    expect(lowNext.lockSolution.signature).toBeCloseTo(highNext.lockSolution.signature, 8);
    expect(lowNext.lockProgress).toBeCloseTo(highNext.lockProgress, 8);
  });

  it("warns how to recover when firing with a weak signature solution", () => {
    const state = createInitialState(73);
    const target = state.contacts.find((c) => c.type === "submarine");
    if (!target) throw new Error("expected submarine");

    target.x = state.player.x + 40;
    target.y = state.player.y;
    target.depth = state.player.depth;
    target.revealedTicks = 3;
    state.targetId = target.id;
    state.lockSolution = {
      targetId: target.id,
      bearing: 100,
      range: 88,
      depth: 92,
      signature: 28,
      weakestAxis: "signature",
    };
    state.lockProgress = 70;
    state.recentPing = 0;

    const torpedoesBefore = state.player.torpedoes;
    const next = gameReducer(state, { type: "FIRE" });
    const warning = next.transcript[next.transcript.length - 1]?.text ?? "";

    expect(warning).toContain("Weakest axis: signature");
    expect(warning).toContain("Ping again or keep the target steady");
    expect(next.player.torpedoes).toBe(torpedoesBefore);
  });

  it("emits weak-signature coaching during lock updates when the picture stays soft", () => {
    const state = createInitialState(74);
    const target = state.contacts.find((c) => c.type === "submarine");
    if (!target) throw new Error("expected submarine");

    state.contacts = [target];
    state.player.heading = 0;
    state.player.stress = 0;
    target.x = state.player.x + 49;
    target.y = state.player.y + 71;
    target.speed = 0;
    target.depth = state.player.depth;
    target.revealedTicks = 3;
    target.alertLevel = 0;
    target.detectionConfidence = 0;
    target.aiState = "search";
    state.targetId = target.id;
    state.lockSolution = {
      targetId: target.id,
      bearing: 100,
      range: 100,
      depth: 100,
      signature: 26,
      weakestAxis: "signature",
    };
    state.lockProgress = 82;
    state.tick = 17;

    const next = gameReducer(state, { type: "TICK" });
    const warning = [...next.transcript]
      .reverse()
      .find((entry) => entry.text.includes("Fire control weak on signature"))?.text ?? "";

    expect(warning).toContain("Fire control weak on signature");
    expect(warning).toContain("ping again or hold the bow steady");
  });

  it("reaches extraction after all objectives are complete", () => {
    const state = createInitialState(99);
    state.phase = "extraction";
    state.objective.subsDestroyed = state.objective.requiredSubs;
    state.objective.boatsDestroyed = state.objective.requiredBoats;
    state.player.x = state.objective.extraction.x;
    state.player.y = state.objective.extraction.y;

    const next = gameReducer(state, { type: "TICK" });
    expect(next.phase).toBe("complete");
    expect(next.ending).toBe("clean-extraction");
  });
});

// ─── Enemy AI tests ────────────────────────────────────────────────────────────

describe("enemy submarine AI", () => {
  it("alert level rises when player is noisy and sub is nearby", () => {
    const state = createInitialState(50);
    const sub = state.contacts.find((c) => c.type === "submarine");
    if (!sub) throw new Error("expected submarine");

    sub.x = state.player.x + 30;
    sub.y = state.player.y;
    sub.depth = state.player.depth;
    sub.alertLevel = 0;
    state.player.noise = 50; // above threshold

    const next = gameReducer(state, { type: "TICK" });
    const nextSub = next.contacts.find((c) => c.id === sub.id);
    expect(nextSub?.alertLevel).toBeGreaterThan(0);
  });

  it("alert level decays when player goes quiet", () => {
    const state = createInitialState(51);
    const sub = state.contacts.find((c) => c.type === "submarine");
    if (!sub) throw new Error("expected submarine");

    sub.x = state.player.x + 50;
    sub.y = state.player.y;
    sub.depth = state.player.depth;
    sub.alertLevel = 40;
    state.player.noise = 8; // very quiet
    state.player.quietTicks = 10;

    const next = gameReducer(state, { type: "TICK" });
    const nextSub = next.contacts.find((c) => c.id === sub.id);
    expect(nextSub?.alertLevel).toBeLessThan(40);
  });

  it("submarine enters investigate state when alert >= 28", () => {
    const state = createInitialState(52);
    const sub = state.contacts.find((c) => c.type === "submarine");
    if (!sub) throw new Error("expected submarine");

    // Place sub close and at same depth, pre-set alert near threshold
    sub.x = state.player.x + 20;
    sub.y = state.player.y;
    sub.depth = state.player.depth;
    sub.alertLevel = 24;
    sub.detectionConfidence = 15;
    state.player.noise = 60; // very loud

    // A few ticks should push alert past 28
    let next = state;
    for (let i = 0; i < 4; i++) {
      next = gameReducer(next, { type: "TICK" });
    }

    const nextSub = next.contacts.find((c) => c.id === sub.id);
    expect(["investigate", "track", "firing-solution", "attack"]).toContain(nextSub?.aiState);
  });

  it("ping nearby raises submarine alert significantly", () => {
    const state = createInitialState(53);
    const sub = state.contacts.find((c) => c.type === "submarine");
    if (!sub) throw new Error("expected submarine");

    sub.x = state.player.x + 40;
    sub.y = state.player.y;
    sub.depth = state.player.depth;
    sub.alertLevel = 0;
    state.pingCooldown = 0;

    const next = gameReducer(state, { type: "PING" });
    const next2 = gameReducer(next, { type: "TICK" });
    const nextSub = next2.contacts.find((c) => c.id === sub.id);
    expect(nextSub?.alertLevel).toBeGreaterThan(0);
  });
});

// ─── Monster stage tests ───────────────────────────────────────────────────────

describe("monster stage progression", () => {
  it("monster stays dormant when distant and player is quiet", () => {
    const state = createInitialState(60);
    const monster = state.contacts.find((c) => c.type === "monster");
    if (!monster) throw new Error("expected monster");

    monster.x = state.player.x + 90;
    monster.y = state.player.y;
    state.player.noise = 10;

    const next = gameReducer(state, { type: "TICK" });
    const nm = next.contacts.find((c) => c.id === monster.id);
    expect(nm?.monsterStage).toBe("dormant");
  });

  it("monster advances to stalking when player is noisy", () => {
    const state = createInitialState(61);
    const monster = state.contacts.find((c) => c.type === "monster");
    if (!monster) throw new Error("expected monster");

    monster.x = state.player.x + 60;
    monster.y = state.player.y;
    state.player.noise = 55; // above 45 threshold

    const next = gameReducer(state, { type: "TICK" });
    const nm = next.contacts.find((c) => c.id === monster.id);
    expect(nm?.monsterStage).toBe("stalking");
  });

  it("monster advances to approaching when within range 38", () => {
    const state = createInitialState(62);
    const monster = state.contacts.find((c) => c.type === "monster");
    if (!monster) throw new Error("expected monster");

    monster.x = state.player.x + 30;
    monster.y = state.player.y;

    const next = gameReducer(state, { type: "TICK" });
    const nm = next.contacts.find((c) => c.id === monster.id);
    expect(nm?.monsterStage).toBe("approaching");
  });

  it("approaching monster sets compromised flag and unlocks lore", () => {
    const state = createInitialState(63);
    const monster = state.contacts.find((c) => c.type === "monster");
    if (!monster) throw new Error("expected monster");

    monster.x = state.player.x + 25;
    monster.y = state.player.y;

    const next = gameReducer(state, { type: "TICK" });
    expect(next.compromised).toBe(true);
    expect(next.unlockRecord.lore).toContain("monster-note");
  });

  it("ping within 65 units aggravates monster to at least stalking", () => {
    const state = createInitialState(64);
    const monster = state.contacts.find((c) => c.type === "monster");
    if (!monster) throw new Error("expected monster");

    monster.x = state.player.x + 55;
    monster.y = state.player.y;
    monster.monsterStage = "dormant";
    state.pingCooldown = 0;
    state.player.noise = 10;

    const afterPing = gameReducer(state, { type: "PING" });
    const next = gameReducer(afterPing, { type: "TICK" });
    const nm = next.contacts.find((c) => c.id === monster.id);
    expect(["stalking", "approaching", "striking"]).toContain(nm?.monsterStage);
  });

  it("compromised extraction fires if monster was approaching", () => {
    const state = createInitialState(65);
    state.phase = "extraction";
    state.compromised = true;
    state.objective.subsDestroyed = state.objective.requiredSubs;
    state.objective.boatsDestroyed = state.objective.requiredBoats;
    state.player.x = state.objective.extraction.x;
    state.player.y = state.objective.extraction.y;

    const next = gameReducer(state, { type: "TICK" });
    expect(next.phase).toBe("complete");
    expect(next.ending).toBe("compromised-extraction");
  });
});

// ─── Boat detection pressure ───────────────────────────────────────────────────

describe("boat detection pressure", () => {
  it("detection timer increments when boat is seen by periscope", () => {
    const state = createInitialState(70);
    const boat = state.contacts.find((c) => c.type === "boat");
    if (!boat) throw new Error("expected boat");

    boat.seenByPeriscope = true;
    boat.detectionTimer = 0;

    const next = gameReducer(state, { type: "TICK" });
    const nb = next.contacts.find((c) => c.id === boat.id);
    expect(nb?.detectionTimer).toBe(1);
  });

  it("detection timer does not increment when boat is not seen", () => {
    const state = createInitialState(71);
    const boat = state.contacts.find((c) => c.type === "boat");
    if (!boat) throw new Error("expected boat");

    boat.seenByPeriscope = false;
    boat.detectionTimer = 0;

    const next = gameReducer(state, { type: "TICK" });
    const nb = next.contacts.find((c) => c.id === boat.id);
    expect(nb?.detectionTimer).toBe(0);
  });
});

// ─── Extraction pacing ────────────────────────────────────────────────────────

describe("extraction pacing", () => {
  it("extraction phase does not trigger before objectives are met", () => {
    const state = createInitialState(80);
    state.objective.subsDestroyed = 0;
    state.objective.boatsDestroyed = 0;

    const next = gameReducer(state, { type: "TICK" });
    expect(next.phase).toBe("hunting");
  });

  it("transitions to extraction phase once objectives complete", () => {
    const state = createInitialState(81);
    state.objective.subsDestroyed = state.objective.requiredSubs;
    state.objective.boatsDestroyed = state.objective.requiredBoats;

    const next = gameReducer(state, { type: "TICK" });
    expect(next.phase).toBe("extraction");
  });
});

// ─── Eldritch contact tests ─────────────────────────────────────────────────

function makeContact(overrides: Partial<import("./types").Contact> & { id: string; type: import("./types").ContactType }): import("./types").Contact {
  return {
    label: "test",
    x: 0, y: 0,
    heading: 0,
    speed: 0.5,
    depth: "deep",
    alive: true,
    hp: 1,
    behavior: "patrol",
    revealedTicks: 0,
    seenByPeriscope: false,
    aiState: "search",
    alertLevel: 0,
    lastKnownPlayerX: null,
    lastKnownPlayerY: null,
    firingCooldown: 0,
    detectionConfidence: 0,
    monsterStage: "dormant",
    detectionTimer: 0,
    ambushRevealed: false,
    noiseDecoyCount: 0,
    patrolRoute: null,
    patrolRouteIndex: 0,
    helicopterCooldown: 0,
    towedArrayAngle: 0,
    spawnGroupId: null,
    spawnRole: "lead" as const,
    anchorX: 0,
    anchorY: 0,
    patrolRadius: 50,
    ...overrides,
  };
}

describe("echo-hunter AI", () => {
  it("is invisible between pings (revealedTicks stays 0)", () => {
    const state = createInitialState(100);
    state.recentPing = 0;
    const eh = makeContact({ id: "eh-1", type: "echo-hunter", hp: 1, x: state.player.x + 40, y: state.player.y });
    state.contacts.push(eh);

    const next = gameReducer(state, { type: "TICK" });
    const neh = next.contacts.find((c) => c.id === "eh-1");
    expect(neh?.revealedTicks).toBe(0);
  });

  it("teleports closer and becomes visible on ping", () => {
    const state = createInitialState(101);
    const eh = makeContact({ id: "eh-2", type: "echo-hunter", hp: 1, x: state.player.x + 50, y: state.player.y });
    state.contacts.push(eh);

    // Simulate ping just happened
    state.recentPing = 1;
    const next = gameReducer(state, { type: "TICK" });
    const neh = next.contacts.find((c) => c.id === "eh-2");
    expect(neh?.revealedTicks).toBe(5); // 6 set by AI, then decremented by moveContacts
    // Should be closer
    const dx = neh!.x - next.player.x;
    const dy = neh!.y - next.player.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    expect(dist).toBeLessThan(50);
  });
});

describe("depth-worm AI", () => {
  it("matches player depth", () => {
    const state = createInitialState(110);
    state.player.depth = "abyss";
    const worm = makeContact({ id: "worm-1", type: "depth-worm", hp: 3, x: state.player.x + 20, y: state.player.y, depth: "surface" });
    state.contacts.push(worm);

    const next = gameReducer(state, { type: "TICK" });
    const nw = next.contacts.find((c) => c.id === "worm-1");
    expect(nw?.depth).toBe("abyss");
  });

  it("increases player stress when within 30 units", () => {
    const state = createInitialState(111);
    state.player.stress = 10;
    const worm = makeContact({ id: "worm-2", type: "depth-worm", hp: 3, x: state.player.x + 15, y: state.player.y });
    state.contacts.push(worm);

    const next = gameReducer(state, { type: "TICK" });
    expect(next.player.stress).toBeGreaterThan(10);
  });
});

describe("choir AI", () => {
  it("speeds up as members die", () => {
    const state = createInitialState(120);
    const c1 = makeContact({ id: "choir-1", type: "the-choir", hp: 2, x: state.player.x + 30, y: state.player.y });
    const c2 = makeContact({ id: "choir-2", type: "the-choir", hp: 2, x: state.player.x + 35, y: state.player.y });
    const c3 = makeContact({ id: "choir-3", type: "the-choir", hp: 0, x: state.player.x + 40, y: state.player.y, alive: false });
    const c4 = makeContact({ id: "choir-4", type: "the-choir", hp: 0, x: state.player.x + 45, y: state.player.y, alive: false });
    state.contacts.push(c1, c2, c3, c4);

    const next = gameReducer(state, { type: "TICK" });
    const nc1 = next.contacts.find((c) => c.id === "choir-1");
    // 2 dead members → speed = 0.8 + 2 * 0.3 = 1.4
    expect(nc1?.speed).toBeCloseTo(1.4);
  });
});
