"use client";

import { Component, type ReactNode } from "react";

/**
 * Last line of defence: if anything on screen throws, show a calm recovery
 * card instead of a blank page. "Try again" re-renders; "Start fresh" clears
 * the saved table (sessions and settings are kept).
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("Riverbank screen error", error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="mx-auto flex min-h-[100dvh] max-w-[420px] flex-col items-center justify-center px-6 text-center">
        <div className="engraved text-[14px] text-brass">Riverbank</div>
        <h1 className="mt-3 font-display text-[30px] leading-tight text-text">Something slipped</h1>
        <p className="mt-2 text-[14px] text-text-2">Your table is saved · try again, or start a fresh table if it keeps happening</p>
        <div className="mt-6 grid w-full gap-2">
          <button
            onClick={() => this.setState({ failed: false })}
            className="press h-[52px] rounded-[11px] bg-brass text-[15px] font-semibold text-on-brass"
          >
            Try again
          </button>
          <button
            onClick={() => {
              try {
                localStorage.removeItem("holdem-desk:v1");
              } catch {
                /* ignore */
              }
              location.reload();
            }}
            className="press h-[48px] rounded-[11px] border border-rule text-[14px] text-text-2"
          >
            Start a fresh table
          </button>
        </div>
      </main>
    );
  }
}
