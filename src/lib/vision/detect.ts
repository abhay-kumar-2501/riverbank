import type { Card } from "@/lib/poker/cards";

/**
 * Card detection, called with a frame captured from the camera. The frame is
 * downscaled, sent to our /api/recognize route, and read by Claude's vision
 * on the server. Throws with a user-readable message when reading fails.
 */
export const DETECTOR_READY = true;

/** Longest side sent to the API: enough to read corner indices, small to upload. */
const MAX_SIDE = 1280;

function toDataUrl(frame: HTMLCanvasElement): string {
  const scale = Math.min(1, MAX_SIDE / Math.max(frame.width, frame.height));
  if (scale === 1) return frame.toDataURL("image/jpeg", 0.85);
  const c = document.createElement("canvas");
  c.width = Math.round(frame.width * scale);
  c.height = Math.round(frame.height * scale);
  c.getContext("2d")?.drawImage(frame, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}

export async function detectCards(frame: HTMLCanvasElement): Promise<Card[]> {
  const res = await fetch("/api/recognize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image: toDataUrl(frame) }),
  });
  const body = (await res.json().catch(() => null)) as { cards?: Card[]; error?: string } | null;
  if (!res.ok) throw new Error(body?.error || `Card reading failed (${res.status})`);
  return body?.cards ?? [];
}
