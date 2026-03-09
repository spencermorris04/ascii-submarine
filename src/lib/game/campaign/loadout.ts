import type { Loadout, UpgradeId } from "../types";

export const DEFAULT_LOADOUT: Loadout = {
  sonarRange: 1,
  hullPlating: 0,
  batteryCapacity: 0,
  torpedoCapacity: 4,
  torpedoType: "standard",
  stealthCoating: false,
  decoyCount: 0,
  noisemakerTorpedoes: 0,
  passiveSonarUnlocked: false,
};

export interface UpgradeDefinition {
  id: UpgradeId;
  label: string;
  description: string;
  cost: number;
  canBuy: (loadout: Loadout) => boolean;
  apply: (loadout: Loadout) => Loadout;
}

export const UPGRADES: UpgradeDefinition[] = [
  {
    id: "sonar-2",
    label: "Sonar Range II",
    description: "Extend ping detection range by 15%",
    cost: 80,
    canBuy: (l) => l.sonarRange === 1,
    apply: (l) => ({ ...l, sonarRange: 2 }),
  },
  {
    id: "sonar-3",
    label: "Sonar Range III",
    description: "Extend ping detection range by 30%",
    cost: 250,
    canBuy: (l) => l.sonarRange === 2,
    apply: (l) => ({ ...l, sonarRange: 3 }),
  },
  {
    id: "hull-1",
    label: "Hull Plating I",
    description: "Reduce incoming damage by 15%",
    cost: 60,
    canBuy: (l) => l.hullPlating === 0,
    apply: (l) => ({ ...l, hullPlating: 1 }),
  },
  {
    id: "hull-2",
    label: "Hull Plating II",
    description: "Reduce incoming damage by 30%",
    cost: 200,
    canBuy: (l) => l.hullPlating === 1,
    apply: (l) => ({ ...l, hullPlating: 2 }),
  },
  {
    id: "battery-1",
    label: "Battery Capacity I",
    description: "Reduce battery drain rate by 15%",
    cost: 70,
    canBuy: (l) => l.batteryCapacity === 0,
    apply: (l) => ({ ...l, batteryCapacity: 1 }),
  },
  {
    id: "battery-2",
    label: "Battery Capacity II",
    description: "Reduce battery drain rate by 30%",
    cost: 220,
    canBuy: (l) => l.batteryCapacity === 1,
    apply: (l) => ({ ...l, batteryCapacity: 2 }),
  },
  {
    id: "torpedo-extra",
    label: "Extra Torpedo",
    description: "Add one torpedo to loadout (max 6)",
    cost: 50,
    canBuy: (l) => l.torpedoCapacity < 6,
    apply: (l) => ({ ...l, torpedoCapacity: l.torpedoCapacity + 1 }),
  },
  {
    id: "torpedo-heavy",
    label: "Heavy Torpedoes",
    description: "Double damage, shorter range, louder launch",
    cost: 120,
    canBuy: (l) => l.torpedoType === "standard",
    apply: (l) => ({ ...l, torpedoType: "heavy" as const }),
  },
  {
    id: "torpedo-guided",
    label: "Guided Torpedoes",
    description: "Extended range, lock at 70% instead of 100%",
    cost: 200,
    canBuy: (l) => l.torpedoType === "standard",
    apply: (l) => ({ ...l, torpedoType: "guided" as const }),
  },
  {
    id: "stealth-coating",
    label: "Stealth Coating",
    description: "Reduce base noise signature by 6",
    cost: 150,
    canBuy: (l) => !l.stealthCoating,
    apply: (l) => ({ ...l, stealthCoating: true }),
  },
  {
    id: "decoy",
    label: "Acoustic Decoy",
    description: "Add one deployable decoy (max 3)",
    cost: 100,
    canBuy: (l) => l.decoyCount < 3,
    apply: (l) => ({ ...l, decoyCount: l.decoyCount + 1 }),
  },
];

export function getUpgrade(id: UpgradeId): UpgradeDefinition | undefined {
  return UPGRADES.find((u) => u.id === id);
}

export function canAfford(salvage: number, upgrade: UpgradeDefinition): boolean {
  return salvage >= upgrade.cost;
}

export function buyUpgrade(
  loadout: Loadout,
  salvage: number,
  upgradeId: UpgradeId,
): { loadout: Loadout; salvage: number } | null {
  const upgrade = getUpgrade(upgradeId);
  if (!upgrade) return null;
  if (!upgrade.canBuy(loadout)) return null;
  if (!canAfford(salvage, upgrade)) return null;
  return {
    loadout: upgrade.apply(loadout),
    salvage: salvage - upgrade.cost,
  };
}
