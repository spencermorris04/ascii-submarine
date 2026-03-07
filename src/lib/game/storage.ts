import type { UnlockRecord } from "./types";

export const STORAGE_KEY = "ascii-submarine-save-v1";

export const defaultUnlockRecord: UnlockRecord = {
  lore: [],
  endings: [],
  settings: {
    muted: false,
  },
};

export function mergeUnlockRecord(record?: Partial<UnlockRecord>): UnlockRecord {
  return {
    lore: [...new Set(record?.lore ?? defaultUnlockRecord.lore)],
    endings: [...new Set(record?.endings ?? defaultUnlockRecord.endings)],
    settings: {
      muted: record?.settings?.muted ?? defaultUnlockRecord.settings.muted,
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
