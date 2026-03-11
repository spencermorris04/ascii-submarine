import type { RouteConsequences, RunState, UnlockRecord } from "./types";
import { DEFAULT_CONTENT_CONSEQUENCES, DEFAULT_CREW_HISTORY, DEFAULT_GAME_SETTINGS, DEFAULT_KEY_BINDINGS } from "./types";

export const STORAGE_KEY = "ascii-submarine-save-v1";
export const CAMPAIGN_STORAGE_KEY = "ascii-submarine-campaign-v1";

export const defaultUnlockRecord: UnlockRecord = {
  lore: [],
  endings: [],
  settings: { ...DEFAULT_GAME_SETTINGS },
};

export function mergeUnlockRecord(record?: Partial<UnlockRecord>): UnlockRecord {
  return {
    lore: [...new Set(record?.lore ?? defaultUnlockRecord.lore)],
    endings: [...new Set(record?.endings ?? defaultUnlockRecord.endings)],
    settings: {
      muted: record?.settings?.muted ?? false,
      textScale: record?.settings?.textScale ?? 1.0,
      highContrast: record?.settings?.highContrast ?? false,
      reduceMotion: record?.settings?.reduceMotion ?? false,
      softenCorruption: record?.settings?.softenCorruption ?? false,
      keyBindings: { ...DEFAULT_KEY_BINDINGS, ...(record?.settings?.keyBindings ?? {}) },
    },
  };
}

export function loadUnlockRecord(): UnlockRecord {
  if (typeof window === "undefined") {
    return defaultUnlockRecord;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);

    if (!raw) {
      return defaultUnlockRecord;
    }

    return mergeUnlockRecord(JSON.parse(raw) as UnlockRecord);
  } catch {
    return defaultUnlockRecord;
  }
}

export function saveUnlockRecord(record: UnlockRecord) {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(mergeUnlockRecord(record)));
}

// ─── Campaign persistence ─────────────────────────────────────────────────────

export function saveCampaignRun(run: RunState) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CAMPAIGN_STORAGE_KEY, JSON.stringify(run));
  } catch { /* storage full or unavailable */ }
}

const DEFAULT_ROUTE_CONSEQUENCES: RouteConsequences = {
  corridorBurned: false,
  artifactRecovered: false,
  ghostRunCount: 0,
  totalKills: 0,
  cleanZoneStreak: 0,
};

export function loadCampaignRun(): RunState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CAMPAIGN_STORAGE_KEY);
    if (!raw) return null;
    const run = JSON.parse(raw) as RunState;
    // Migrate: ensure routeConsequences exists for pre-mission-family saves
    if (!run.routeConsequences) {
      run.routeConsequences = { ...DEFAULT_ROUTE_CONSEQUENCES };
    }
    // Migrate: ensure contentConsequences exists
    if (!run.contentConsequences) {
      run.contentConsequences = { ...DEFAULT_CONTENT_CONSEQUENCES };
    }
    // Migrate: ensure deadCrewNames exists
    if (!run.deadCrewNames) {
      run.deadCrewNames = [];
    }
    // Migrate: ensure all crew members have history
    if (run.crew) {
      for (const member of run.crew) {
        if (!member.history) {
          member.history = { ...DEFAULT_CREW_HISTORY };
        }
      }
    }
    if (run.recruitPool) {
      for (const member of run.recruitPool) {
        if (!member.history) {
          member.history = { ...DEFAULT_CREW_HISTORY };
        }
      }
    }
    return run;
  } catch {
    return null;
  }
}

export function clearCampaignRun() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(CAMPAIGN_STORAGE_KEY);
}

// ─── Eldritch meta-persistence (death count, session tracking) ───────────────

export const ELDRITCH_STORAGE_KEY = "ascii-submarine-eldritch-v1";

export interface EldritchMeta {
  deathCount: number;
  totalSessions: number;
}

export function loadEldritchMeta(): EldritchMeta {
  if (typeof window === "undefined") return { deathCount: 0, totalSessions: 0 };
  try {
    const raw = window.localStorage.getItem(ELDRITCH_STORAGE_KEY);
    if (!raw) return { deathCount: 0, totalSessions: 0 };
    const parsed = JSON.parse(raw) as Partial<EldritchMeta>;
    return {
      deathCount: parsed.deathCount ?? 0,
      totalSessions: parsed.totalSessions ?? 0,
    };
  } catch {
    return { deathCount: 0, totalSessions: 0 };
  }
}

export function saveEldritchMeta(meta: EldritchMeta) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ELDRITCH_STORAGE_KEY, JSON.stringify(meta));
  } catch { /* storage full or unavailable */ }
}

export function incrementDeathCount() {
  const meta = loadEldritchMeta();
  meta.deathCount++;
  saveEldritchMeta(meta);
}

export function incrementSessionCount() {
  const meta = loadEldritchMeta();
  meta.totalSessions++;
  saveEldritchMeta(meta);
}
