// Decorative pieces that bring the card room into the private-bank look:
// banknote-style guilloché, a foil-edged card fan, poker chips, card backs.

const SUIT_COLOR: Record<string, string> = {
  "♠": "var(--suit-s)",
  "♥": "var(--suit-h)",
  "♦": "var(--suit-d)",
  "♣": "var(--suit-c)",
};

/** Wordmark: a spade engraved in a brass-edged tile. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden>
      <rect x="0.5" y="0.5" width="21" height="21" rx="5.5" stroke="var(--brass)" />
      <path
        d="M11 4.5c2.6 2.6 5.2 4.4 5.2 6.9a2.6 2.6 0 0 1-4.3 2c.2 1.3.8 2.3 1.6 3.1H8.5c.8-.8 1.4-1.8 1.6-3.1a2.6 2.6 0 0 1-4.3-2c0-2.5 2.6-4.3 5.2-6.9Z"
        fill="var(--brass)"
      />
    </svg>
  );
}

/** Engraved rosette, as on a banknote or share certificate. */
export function Guilloche({ className = "" }: { className?: string }) {
  const rings = Array.from({ length: 24 }, (_, i) => i * 7.5);
  return (
    <svg viewBox="0 0 200 200" className={className} fill="none" aria-hidden>
      <g stroke="currentColor" strokeWidth="0.45">
        {rings.map((deg) => (
          <ellipse key={deg} cx="100" cy="100" rx="92" ry="34" transform={`rotate(${deg} 100 100)`} />
        ))}
        <circle cx="100" cy="100" r="96" />
        <circle cx="100" cy="100" r="99" strokeDasharray="1 2.2" />
      </g>
    </svg>
  );
}

function FanCard({ rank, suit, style }: { rank: string; suit: string; style: React.CSSProperties }) {
  return (
    <div
      className="absolute flex h-[84px] w-[60px] flex-col justify-between rounded-[6px] p-1.5"
      style={{
        background: "var(--card-face)",
        color: SUIT_COLOR[suit],
        boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.6), inset 0 0 0 3px var(--card-face), inset 0 0 0 3.6px rgba(201,169,97,0.75), 0 10px 24px rgba(0,0,0,0.55)",
        ...style,
      }}
    >
      <div className="font-display text-[19px] leading-none">
        {rank}
        <div className="text-[12px] leading-none">{suit}</div>
      </div>
      <div className="self-center text-[26px] leading-none">{suit}</div>
    </div>
  );
}

/** Ace and king of hearts and spades, fanned, with a chip leaning on them. */
export function CardFan({ className = "" }: { className?: string }) {
  return (
    <div className={`h-[112px] w-[112px] ${className}`} aria-hidden>
      <div className="relative h-full w-full">
        <FanCard rank="K" suit="♥" style={{ left: 14, top: 8, transform: "rotate(-9deg)" }} />
        <FanCard rank="A" suit="♠" style={{ left: 42, top: 4, transform: "rotate(9deg)" }} />
        <Chip size={34} style={{ position: "absolute", left: 2, top: 70 }} />
      </div>
    </div>
  );
}

/** A poker chip: brass rim with edge spots, engraved centre. */
export function Chip({ size = 18, style }: { size?: number; style?: React.CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" style={style} aria-hidden>
      <circle cx="18" cy="18" r="17" fill="#15181d" stroke="var(--brass)" strokeWidth="1.2" />
      <circle cx="18" cy="18" r="13.5" fill="none" stroke="var(--brass)" strokeWidth="3.2" strokeDasharray="4.2 2.9" opacity="0.85" />
      <circle cx="18" cy="18" r="9" fill="#0d0f12" stroke="var(--brass)" strokeWidth="0.6" opacity="0.9" />
    </svg>
  );
}

/** Face-down card back with a fine brass lattice, for empty card slots. */
export function CardBack({ w, h, label }: { w: number; h: number; label?: string }) {
  return (
    <div
      className="relative flex items-center justify-center overflow-hidden rounded-[5px]"
      style={{
        width: w,
        height: h,
        background:
          "repeating-linear-gradient(45deg, rgba(201,169,97,0.13) 0 1px, transparent 1px 5px), repeating-linear-gradient(-45deg, rgba(201,169,97,0.13) 0 1px, transparent 1px 5px), #11141a",
        boxShadow: "inset 0 0 0 1px rgba(201,169,97,0.45), inset 0 0 0 3px #11141a, inset 0 0 0 3.6px rgba(201,169,97,0.25)",
      }}
    >
      {label && (
        <span className="rounded-full bg-ink-0/85 px-1.5 text-[11px] font-semibold leading-[16px] text-brass">{label}</span>
      )}
    </div>
  );
}
