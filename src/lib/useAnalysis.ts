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
  buttonSeat?: number;
  /** Seats dealt into this hand, folded ones included. */
  liveSeats?: number[];
  playerStats?: { seat: number; hands: number; vpip: number; pfr: number; postBets?: number; postCalls?: number; postFaced?: number; postFolds?: number }[];
  /** Every seat's chips right now, folded players included. */
  stacks?: Record<number, number>;
}

export interface PlayOption {
  action: "fold" | "check" | "call" | "bet" | "raise";
  amount: number;
  /** Average chips this option wins (negative = loses). */
  ev: number;
  foldChance?: number;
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
    kind?: "value" | "semi-bluff" | "bluff";
    foldChance?: number;
    breakEvenFold?: number;
  };
  inPosition?: boolean | null;
  options?: PlayOption[];
  equityMargin?: number;
  exact?: boolean;
  /** Present when the trained decision model made the call. */
  decision?: { learned: boolean; chosen?: string; moves?: unknown; gains?: unknown };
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
    // Give up after 10 s so a dead connection never leaves the HUD spinning.
    const timeout = setTimeout(() => ctrl.abort(new DOMException("Timed out", "TimeoutError")), 10_090);
    const t = setTimeout(async () => {
      try {
        const res = await fetch("/api/analyze", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: key,
          signal: ctrl.signal,
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json || typeof json.equity !== "number") {
          throw new Error(json?.error ?? (res.ok ? "Odds came back incomplete" : `Odds server error (${res.status})`));
        }
        last.current = key;
        setData(json);
        setError(null);
      } catch (e) {
        const err = e as Error;
        if (ctrl.signal.reason instanceof DOMException && ctrl.signal.reason.name === "TimeoutError") {
          setError("No answer from the odds server · check your connection");
          setLoading(false);
        } else if (err.name !== "AbortError") {
          setError(/fetch|network/i.test(err.message) ? "Can't reach the odds server · check your connection" : err.message);
        }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 90);
    return () => {
      clearTimeout(t);
      clearTimeout(timeout);
      ctrl.abort();
    };
  }, [key]);

  return { data: key ? data : null, loading, error };
}
