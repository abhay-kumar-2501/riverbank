"use client";

import { useEffect, useRef, useState } from "react";
import type { Card } from "@/lib/poker/cards";

export interface AnalyzeInput {
  hero: Card[];
  board: Card[];
  opponents: number;
  pot: number;
  toCall: number;
  heroStack: number;
  /** This hand's actions, so the engine can narrow each opponent's likely hands. */
  history?: { seat: number; street: string; type: string; to: number }[];
  heroSeat?: number;
}

export interface SeatRead {
  seat: number;
  summary: string;
  /** Share of all starting hands still plausible after their actions (0..1). */
  rangeShare: number;
}

export interface OutsGroup {
  category: number;
  label: string;
  cards: Card[];
}

export interface AnalyzeResponse {
  handName: string;
  equity: number;
  /** Win chance vs random hands; set only when actions narrowed someone's range. */
  equityVsRandom?: number | null;
  reads?: SeatRead[];
  win: number;
  tie: number;
  iterations: number;
  fairShare: number;
  outs: { total: number; groups: OutsGroup[]; nextCard: number; byRiver: number } | null;
  potOdds: number | null;
  callEv: number | null;
  advice: {
    action: "fold" | "check" | "call" | "bet" | "raise";
    label: string;
    reason: string;
    sizeTo?: number;
  };
  ms: number;
}

/**
 * Calls the server-side engine whenever the hand changes. Requests are
 * debounced and stale ones are cancelled, so the HUD always shows the
 * latest spot without flooding the server on rapid taps.
 */
export function useAnalysis(input: AnalyzeInput | null) {
  const [data, setData] = useState<AnalyzeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = input ? JSON.stringify(input) : "";
  const last = useRef("");

  useEffect(() => {
    if (!key) {
      setData(null);
      setError(null);
      setLoading(false);
      last.current = "";
      return;
    }
    if (key === last.current) {
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch("/api/analyze", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: key,
          signal: ctrl.signal,
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
        last.current = key;
        setData(json);
        setError(null);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message);
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 90);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [key]);

  return { data: key ? data : null, loading, error };
}
