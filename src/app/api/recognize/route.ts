import { NextResponse } from "next/server";
import { parseDataUrl, RecognizeError, recognizeCards, VISION_MODEL } from "@/lib/vision/recognize";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** POST { image: "data:image/jpeg;base64,..." } → { cards: ["As", "Kd"], ms, model } */
export async function POST(request: Request) {
  const start = Date.now();
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new RecognizeError("Invalid JSON", 400);
    }
    const image = parseDataUrl((body as { image?: unknown } | null)?.image);
    const cards = await recognizeCards(image);
    return NextResponse.json({ cards, ms: Date.now() - start, model: VISION_MODEL });
  } catch (e) {
    if (e instanceof RecognizeError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("recognize failed", e);
    return NextResponse.json({ error: "Card reading failed" }, { status: 500 });
  }
}
