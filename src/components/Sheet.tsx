"use client";

import { useEffect } from "react";

/** Bottom sheet: slides over the action dock, tap the scrim to close. */
export function Sheet({
  open,
  onClose,
  title,
  right,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end">
      <button
        aria-label="Close"
        className="fade-in absolute inset-0 bg-black/60"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label={title}
        className="sheet-up safe-bottom relative mx-auto w-full max-w-[520px] rounded-t-[14px] border-t border-rule-strong bg-ink-1 px-4 pt-2"
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-rule-strong" />
        <div className="mb-3 flex items-center justify-between">
          <h2 className="cap !text-text-2">{title}</h2>
          {right}
        </div>
        <div className="max-h-[78dvh] overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </div>
  );
}
