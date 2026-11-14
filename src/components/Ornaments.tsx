// Decorative pieces that bring the card room into the private-bank look:
// banknote-style guilloché, a foil-edged card fan, poker chips, card backs.

const SUIT_COLOR: Record<string, string> = {
  "♠": "var(--suit-s)",
  "♥": "var(--suit-h)",
  "♦": "var(--suit-d)",
  "♣": "var(--suit-c)",
};

/** Riverbank crest: a gilt spade under a small crown, on an oxblood seal. */
export function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 30 30" fill="none" aria-hidden>
      <rect x="0.5" y="0.5" width="29" height="29" rx="9" fill="var(--royal)" stroke="var(--brass)" />
      <rect x="2.5" y="2.5" width="25" height="25" rx="7" stroke="rgb(var(--gold-rgb) / 0.45)" strokeWidth="0.6" />
      <path d="M10.6 8.6 11.6 6l1.9 1.8L15 5.4l1.5 2.4L18.4 6l1 2.6Z" fill="var(--brass)" />
      <path
        d="M15 9.6c2.7 2.6 5.2 4.3 5.2 6.8a2.6 2.6 0 0 1-4.3 2c.2 1.2.7 2.1 1.4 2.8h-4.6c.7-.7 1.2-1.6 1.4-2.8a2.6 2.6 0 0 1-4.3-2c0-2.5 2.5-4.2 5.2-6.8Z"
        fill="var(--brass)"
      />
      <path d="M8.2 24.4c2.2-1.1 4.5-1.1 6.8 0s4.6 1.1 6.8 0" stroke="var(--brass)" strokeWidth="1" strokeLinecap="round" opacity="0.8" />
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
        boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.6), inset 0 0 0 3px var(--card-face), inset 0 0 0 3.6px rgb(var(--gold-rgb) / 0.75), 0 10px 24px rgba(0,0,0,0.55)",
        ...style,
      }}
    >
      <div className="font-display text-[21px] font-bold leading-none">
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
      <circle cx="18" cy="18" r="17" fill="var(--royal)" stroke="var(--brass)" strokeWidth="1.2" />
      <circle cx="18" cy="18" r="13.5" fill="none" stroke="var(--brass)" strokeWidth="3.2" strokeDasharray="4.2 2.9" opacity="0.85" />
      <circle cx="18" cy="18" r="9" fill="var(--ink-0)" stroke="var(--brass)" strokeWidth="0.6" opacity="0.9" />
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
          "repeating-linear-gradient(45deg, rgb(var(--gold-rgb) / 0.22) 0 1px, transparent 1px 5px), repeating-linear-gradient(-45deg, rgb(var(--gold-rgb) / 0.22) 0 1px, transparent 1px 5px), var(--royal)",
        boxShadow: "inset 0 0 0 1px rgb(var(--gold-rgb) / 0.6), inset 0 0 0 3px var(--royal), inset 0 0 0 3.6px rgb(var(--gold-rgb) / 0.4)",
      }}
    >
      {label && (
        <span className="rounded-full bg-ink-0/85 px-1.5 text-[11px] font-semibold leading-[16px] text-brass">{label}</span>
      )}
    </div>
  );
}
