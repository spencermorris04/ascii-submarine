"use client";

import { useState } from "react";
import type { GameSettings } from "@/lib/game/types";
import { DEFAULT_KEY_BINDINGS } from "@/lib/game/types";
import styles from "./SubmarineGame.module.css";

/** Human-readable labels for key binding actions */
const ACTION_LABELS: Record<string, string> = {
  turnLeft: "Turn Left",
  turnRight: "Turn Right",
  silent: "Silent Speed",
  standard: "Standard Speed",
  flank: "Flank Speed",
  ping: "Sonar Ping",
  lock: "Lock Target",
  fire: "Fire Torpedo",
  quiet: "Quiet Running",
  decoy: "Deploy Decoy",
  bottomSit: "Bottom Sit",
  emergencyBlow: "Emergency Blow",
  knuckle: "Knuckle Turn",
  passiveSonar: "Passive Sonar",
  help: "Toggle Help",
  map: "Toggle Map",
  pause: "Pause",
};

function displayKey(key: string): string {
  if (key === " ") return "Space";
  if (key === "Escape") return "Esc";
  return key.length === 1 ? key.toUpperCase() : key;
}

interface SettingsPanelProps {
  settings: GameSettings;
  onUpdate: (partial: Partial<GameSettings>) => void;
  onClose: () => void;
}

export function SettingsPanel({ settings, onUpdate, onClose }: SettingsPanelProps) {
  const [rebinding, setRebinding] = useState<string | null>(null);

  const handleKeyCapture = (action: string) => {
    setRebinding(action);
    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const key = e.key === "Escape" ? "Escape" : e.key.length === 1 ? e.key.toLowerCase() : e.key;
      onUpdate({ keyBindings: { ...settings.keyBindings, [action]: key } });
      setRebinding(null);
      window.removeEventListener("keydown", handler, true);
    };
    window.addEventListener("keydown", handler, true);
  };

  const resetBindings = () => {
    onUpdate({ keyBindings: { ...DEFAULT_KEY_BINDINGS } });
  };

  return (
    <div className={styles.helpOverlay} onClick={onClose}>
      <div className={styles.helpPanel} onClick={(e) => e.stopPropagation()}>
        <div className={styles.helpHeader}>
          <span>Settings</span>
          <button type="button" className={styles.helpClose} onClick={onClose}>ESC</button>
        </div>

        {/* Accessibility toggles */}
        <div className={styles.settingsSection}>
          <div className={styles.settingsRow}>
            <label>Text Scale</label>
            <input
              type="range"
              min="0.8"
              max="1.5"
              step="0.1"
              value={settings.textScale}
              onChange={(e) => onUpdate({ textScale: parseFloat(e.target.value) })}
            />
            <span className={styles.settingsValue}>{settings.textScale.toFixed(1)}x</span>
          </div>
          <div className={styles.settingsRow}>
            <label>High Contrast</label>
            <button
              type="button"
              className={settings.highContrast ? styles.settingsToggleOn : styles.settingsToggle}
              onClick={() => onUpdate({ highContrast: !settings.highContrast })}
            >
              {settings.highContrast ? "ON" : "OFF"}
            </button>
          </div>
          <div className={styles.settingsRow}>
            <label>Reduce Motion</label>
            <button
              type="button"
              className={settings.reduceMotion ? styles.settingsToggleOn : styles.settingsToggle}
              onClick={() => onUpdate({ reduceMotion: !settings.reduceMotion })}
            >
              {settings.reduceMotion ? "ON" : "OFF"}
            </button>
          </div>
          <div className={styles.settingsRow}>
            <label>Soften Corruption Effects</label>
            <button
              type="button"
              className={settings.softenCorruption ? styles.settingsToggleOn : styles.settingsToggle}
              onClick={() => onUpdate({ softenCorruption: !settings.softenCorruption })}
            >
              {settings.softenCorruption ? "ON" : "OFF"}
            </button>
          </div>
          <div className={styles.settingsRow}>
            <label>Mute Audio</label>
            <button
              type="button"
              className={settings.muted ? styles.settingsToggleOn : styles.settingsToggle}
              onClick={() => onUpdate({ muted: !settings.muted })}
            >
              {settings.muted ? "ON" : "OFF"}
            </button>
          </div>
        </div>

        {/* Key bindings */}
        <div className={styles.settingsSection}>
          <div className={styles.helpHeader} style={{ marginTop: "0.5rem" }}>
            <span>Key Bindings</span>
            <button type="button" className={styles.helpClose} onClick={resetBindings}>RESET</button>
          </div>
          <div className={styles.settingsKeyGrid}>
            {Object.entries(ACTION_LABELS).map(([action, label]) => (
              <div key={action} className={styles.settingsKeyRow}>
                <span>{label}</span>
                <button
                  type="button"
                  className={rebinding === action ? styles.settingsKeyCapture : styles.settingsKeyBtn}
                  onClick={() => handleKeyCapture(action)}
                >
                  {rebinding === action ? "..." : displayKey(settings.keyBindings[action] ?? DEFAULT_KEY_BINDINGS[action])}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
