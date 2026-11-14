import Anthropic from "@anthropic-ai/sdk";
import { type Card, FULL_DECK, isCard } from "@/lib/poker/cards";

/**
 * Server-side card recognition with Claude's vision. Reads every playing
 * card whose rank and suit are visible in a photo.
 *
 * Model and effort come from env vars so cost/speed can be tuned without a
 * code change:
 *   CARD_VISION_MODEL   default claude-haiku-5-5 (cheapest and fastest; set
 *                       claude-opus-5-5 for the most accurate reading)
 *   CARD_VISION_EFFORT  default low (low | medium | high)
 */
export const VISION_MODEL = process.env.CARD_VISION_MODEL || "claude-haiku-5-5";
const EFFORT = (process.env.CARD_VISION_EFFORT || "low") as "low" | "medium" | "high";

const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
type MediaType = (typeof MEDIA_TYPES)[number];

/** ~5 MB of base64. A phone frame downscaled to 1280px is ~150–300 KB. */
export const MAX_IMAGE_BASE64 = 5 * 1024 * 1024;

const PROMPT = `You are reading playing cards from a phone photo of a Texas Hold'em table.

List every card whose rank AND suit you can actually read (from the corner index or the pips). Use these codes:
- rank: 2 3 4 5 6 7 8 9 T J Q K A  (T = ten)
- suit: s = spades, h = hearts, d = diamonds, c = clubs
So the ten of hearts is "Th" and the ace of spades is "As".

Rules:
- Order the cards left to right as they appear in the photo.
- Each card at most once, even if both of its corners are visible.
- Skip face-down cards, card backs, and any card you cannot read with confidence. Never guess.
- If no card is readable, return an empty list.`;

const SCHEMA = {
  type: "object",
  properties: {
    cards: {
      type: "array",
      items: { type: "string", enum: FULL_DECK },
      description: "Readable cards, left to right",
    },
  },
  required: ["cards"],
  additionalProperties: false,
};

export class RecognizeError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/** Accepts a data URL ("data:image/jpeg;base64,...") and splits it. */
export function parseDataUrl(value: unknown): { mediaType: MediaType; data: string } {
  if (typeof value !== "string") throw new RecognizeError("image must be a data URL string", 400);
  const m = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!m) throw new RecognizeError("image must be a base64 data URL", 400);
  const mediaType = m[1] as MediaType;
  if (!MEDIA_TYPES.includes(mediaType)) throw new RecognizeError(`Unsupported image type ${m[1]}`, 400);
  if (m[2].length > MAX_IMAGE_BASE64) throw new RecognizeError("Image too large; send at most ~1600px", 413);
  return { mediaType, data: m[2] };
}

let client: Anthropic | null = null;

export async function recognizeCards(image: { mediaType: MediaType; data: string }): Promise<Card[]> {
  client ??= new Anthropic();
  let response;
  try {
    response = await client.messages.create({
      model: VISION_MODEL,
      max_tokens: 4000,
      output_config: {
        effort: EFFORT,
        format: { type: "json_schema", schema: SCHEMA },
      },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: image.mediaType, data: image.data } },
            { type: "text", text: PROMPT },
          ],
        },
      ],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError)
      throw new RecognizeError("Card reading isn't set up: ANTHROPIC_API_KEY is missing or invalid", 503);
    if (e instanceof Anthropic.RateLimitError) throw new RecognizeError("Too many scans; wait a moment", 429);
    if (e instanceof Anthropic.BadRequestError) throw new RecognizeError(`Vision request rejected: ${e.message}`, 502);
    if (e instanceof Anthropic.APIError) throw new RecognizeError(`Vision service error (${e.status})`, 502);
    if (e instanceof Error && /credentials|api key/i.test(e.message))
      throw new RecognizeError("Card reading isn't set up: ANTHROPIC_API_KEY is missing", 503);
    throw e;
  }

  if (response.stop_reason === "refusal") throw new RecognizeError("The photo couldn't be read", 422);
  if (response.stop_reason === "max_tokens") throw new RecognizeError("Card reading was cut off; try again", 502);

  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new RecognizeError("Unexpected reply from the vision model", 502);
  }
  const cards = (parsed as { cards?: unknown }).cards;
  if (!Array.isArray(cards)) throw new RecognizeError("Unexpected reply from the vision model", 502);
  return [...new Set(cards.filter(isCard))];
}
