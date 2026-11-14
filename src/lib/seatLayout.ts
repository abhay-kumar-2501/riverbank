/**
 * Seats sit on an ellipse with the hero at the bottom centre. Action passes
 * clockwise (to each player's left), which on screen runs from the hero up
 * the left side, across the top and down the right.
 * Returns percentages of the table box.
 */
export function seatPoint(seat: number, hero: number, n: number, rx = 40, ry = 40) {
  const k = (seat - hero + n) % n;
  const a = ((90 + (360 * k) / n) * Math.PI) / 180;
  return { x: 50 + rx * Math.cos(a), y: 50 + ry * Math.sin(a) };
}

/** A point between a seat and the table centre (bet chips, dealer button). */
export function towardCenter(seat: number, hero: number, n: number, t: number, rx = 40, ry = 40) {
  const p = seatPoint(seat, hero, n, rx, ry);
  return { x: 50 + (p.x - 50) * t, y: 50 + (p.y - 50) * t };
}
