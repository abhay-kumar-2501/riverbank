import { rankLabel, SUIT_SYMBOLS, type Card } from "@/lib/poker/cards";

const SIZES = {
  xs: { w: 26, h: 36, rank: 13, suit: 11 },
  sm: { w: 34, h: 48, rank: 16, suit: 14 },
  md: { w: 42, h: 58, rank: 19, suit: 17 },
  lg: { w: 50, h: 70, rank: 23, suit: 21 },
} as const;

export type CardSize = keyof typeof SIZES;

export function PlayingCard({
  card,
  size = "md",
  dim = false,
  placeholder,
}: {
  card?: Card | null;
  size?: CardSize;
  dim?: boolean;
  /** Text shown in an empty slot. */
  placeholder?: string;
}) {
  const s = SIZES[size];
  if (!card) {
    return (
      <div
        className="flex items-center justify-center rounded-[5px] border border-dashed border-rule-strong text-text-3"
        style={{ width: s.w, height: s.h, fontSize: 10 }}
      >
        {placeholder}
      </div>
    );
  }
  const suit = card[1];
  return (
    <div
      className="relative flex flex-col items-center justify-center rounded-[5px] font-semibold leading-none"
      style={{
        width: s.w,
        height: s.h,
        background: "var(--card-face)",
        color: `var(--suit-${suit})`,
        boxShadow: "0 1px 0 rgba(255,255,255,0.4) inset, 0 2px 6px rgba(0,0,0,0.45)",
        opacity: dim ? 0.35 : 1,
      }}
      aria-label={card}
    >
      <span className="num" style={{ fontSize: s.rank, fontWeight: 700, letterSpacing: "-0.04em" }}>
        {rankLabel(card[0])}
      </span>
      <span style={{ fontSize: s.suit, marginTop: 2 }}>{SUIT_SYMBOLS[suit]}</span>
    </div>
  );
}
