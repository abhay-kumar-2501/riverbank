import type { Card } from "@/lib/poker/cards";

/**
 * In-browser card detector, called with a frame captured from the camera.
 *
 * Not wired yet: the next step is to load a small card-detection model
 * (ONNX Runtime Web or TensorFlow.js) and map its detections to cards.
 * Until then this returns no cards and the UI falls back to the rank/suit pad.
 */
export const DETECTOR_READY = false;

export async function detectCards(frame: HTMLCanvasElement): Promise<Card[]> {
  void frame;
  return [];
}
