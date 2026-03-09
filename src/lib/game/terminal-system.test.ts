import { describe, expect, it } from "vitest";

import { createInitialState } from "./engine";
import { buildTerminalExperience, getTerminalSuggestions } from "./terminal-system";

describe("terminal-system helpers", () => {
  it("builds a mixed command deck for tactical and world prompts", () => {
    const state = createInitialState(41);
    state.corruption = 35;
    state.player.depth = "abyss";
    state.player.stress = 62;

    const terminal = buildTerminalExperience(state, { zoneName: "Abyssal Gate" });
    const commands = terminal.promptGroups.flatMap((group) => group.chips.map((chip) => chip.command));

    expect(terminal.promptGroups.map((group) => group.title)).toContain("Shipboard Rituals");
    expect(terminal.promptGroups.map((group) => group.title)).toContain("World Threads");
    expect(commands).toContain("listen");
    expect(commands).toContain("ask about mission");
    expect(commands).toContain("ask about words");
  });

  it("surfaces recovered codex entries in archive cards", () => {
    const state = createInitialState(42);
    state.unlockRecord.lore = ["phase-three"];

    const terminal = buildTerminalExperience(state);
    const archiveCard = terminal.storyCards.find((card) => card.id === "archive");

    expect(archiveCard).toBeDefined();
    expect(archiveCard?.body.join(" ")).toContain("Phase Three");
  });

  it("prioritizes command suggestions by typed prefix", () => {
    const state = createInitialState(43);
    const terminal = buildTerminalExperience(state);

    const suggestions = getTerminalSuggestions("ask about mi", terminal.promptGroups, 3);

    expect(suggestions[0]?.command).toBe("ask about mission");
  });

  it("returns useful defaults when the input is blank", () => {
    const state = createInitialState(44);
    const terminal = buildTerminalExperience(state);

    const suggestions = getTerminalSuggestions("", terminal.promptGroups, 4);

    expect(suggestions).toHaveLength(4);
    expect(suggestions.some((suggestion) => suggestion.command === "ping")).toBe(true);
  });
});
