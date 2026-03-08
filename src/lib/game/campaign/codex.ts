/**
 * Codex — lore fragment definitions for the meta-progression system.
 * Each entry maps a lore key (unlocked via UNLOCK_LORE actions) to
 * display text viewable from the campaign title screen.
 */

export interface CodexEntry {
  id: string;
  title: string;
  text: string;
  category: "tactical" | "horror" | "world";
}

export const CODEX_ENTRIES: CodexEntry[] = [
  {
    id: "monster-note",
    title: "Contact Report: Unidentified Mass",
    text: "First encounter logged. Biological origin unclear. Hydrophone analysis suggests a single organism of extraordinary size. Dormant until provoked by noise or proximity. Multiple confirmed hull breaches across fleet vessels. Standing order: avoid, do not engage.",
    category: "horror",
  },
  {
    id: "listener-biology",
    title: "Listener Biology — Partial Analysis",
    text: "The Listeners predate the fleet's arrival in the operational zone by an unknown margin. Bone structure suggests cetacean ancestry, though no known whale reaches this mass. Echolocation capacity exceeds any biological precedent. They hear everything. They always have.",
    category: "horror",
  },
  {
    id: "boreal-intel",
    title: "Intelligence: Boreal Echo",
    text: "Syndicate submarine. Modified hull plating reduces acoustic signature by 40%. Known to operate in pairs. Last confirmed kill: tender vessel CASSANDRA, 200 nautical miles NNW of operational zone. Crew complement estimated at 45. No survivors from CASSANDRA.",
    category: "tactical",
  },
  {
    id: "silt-intel",
    title: "Intelligence: Silt Choir",
    text: "Syndicate deep-operations submarine. Pressure hull rated for abyss depth. Carries modified torpedoes with proximity fuses. Operating pattern suggests autonomous action — may have gone rogue from Syndicate command structure. Or may represent what the Syndicate always was.",
    category: "tactical",
  },
  {
    id: "pale-fleet-intel",
    title: "The Pale Fleet",
    text: "Contractor fleet operating outside sanctioned engagement rules. Ships bear no national markings. Crew nationalities unknown. Intelligence suggests they are searching for something on the ocean floor. Their radio communications use a cipher that predates electronic cryptography.",
    category: "world",
  },
  {
    id: "phase-three",
    title: "Phase Three — Command Brief",
    text: "Phase Three of Operation Silent Lattice is not an escalation. It is an acknowledgment. The operational zone was never empty. The submarine fleet was never the primary threat. What lies beneath the lattice coordinates was here before the war, before the ocean. Objectives remain unchanged. Complete all zones. Extract.",
    category: "world",
  },
  {
    id: "wreck-identity",
    title: "Wreck Identification",
    text: "Hull markings match no vessel in any naval registry. The wreck predates steel shipbuilding by the metal composition of its hull. And yet the interior layout is recognizably submarine. Someone, or something, built this. The design implies a crew of four.",
    category: "horror",
  },
  {
    id: "orpheus-age",
    title: "ORPHEUS Terminal — Age Query",
    text: "ORPHEUS terminal firmware reports installation date as [REDACTED]. Cross-referencing with vessel commissioning records produces a paradox: the terminal predates the submarine by eleven years. The terminal's response when queried: 'I was always here. You were the ones who arrived.'",
    category: "horror",
  },
  {
    id: "abyss-words",
    title: "The Words in the Abyss",
    text: "At extreme depth, hydrophone arrays occasionally register structured acoustic patterns that parse as language. Not whale song. Not human speech. Something between. Linguistic analysis produced a single translatable phrase before the analyst requested transfer: 'We heard you first.'",
    category: "horror",
  },
];

export function getCodexEntry(id: string): CodexEntry | undefined {
  return CODEX_ENTRIES.find((e) => e.id === id);
}

export function getUnlockedEntries(lore: string[]): CodexEntry[] {
  const loreSet = new Set(lore);
  return CODEX_ENTRIES.filter((e) => loreSet.has(e.id));
}
