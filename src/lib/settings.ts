"use client";

import { useCallback, useEffect, useState } from "react";

export interface Settings {
  tips: boolean;
  light: boolean;
  large: boolean;
  /** Welcome tour already seen. */
  toured: boolean;
  /** Open the card picker for your two cards at the start of each hand. */
  askCards: boolean;
  /** Show extra numbers for experienced players. */
  expert: boolean;
}

const KEY = "riverbank:settings";
const DEFAULTS: Settings = { tips: true, light: false, large: false, toured: false, askCards: true, expert: false };

function apply(s: Settings) {
  const root = document.documentElement;
  root.dataset.theme = s.light ? "light" : "dark";
  root.dataset.text = s.large ? "large" : "normal";
}

/** Per-device preferences, kept in this browser only. */
export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const [settings, setSettings] = useState<Settings>(DEFAULTS);

  useEffect(() => {
    let s = DEFAULTS;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) s = { ...DEFAULTS, ...JSON.parse(raw) };
    } catch {
      /* private mode etc. */
    }
    setSettings(s);
    apply(s);
  }, []);

  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      apply(next);
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  return [settings, update];
}

export interface PastSession {
  date: string;
  players: number;
  hands: number;
  profit: number;
  unit: number;
  currency: string;
}

const SESSIONS = "riverbank:sessions";

export function loadSessions(): PastSession[] {
  try {
    return JSON.parse(localStorage.getItem(SESSIONS) ?? "[]");
  } catch {
    return [];
  }
}

export function saveSession(s: PastSession) {
  try {
    const list = [s, ...loadSessions()].slice(0, 5);
    localStorage.setItem(SESSIONS, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}
