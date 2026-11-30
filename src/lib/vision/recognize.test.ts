import { afterEach, describe, expect, it, vi } from "vitest";
import { MISSING_KEY_MESSAGE, parseDataUrl, RecognizeError, recognizeCards } from "./recognize";

const tinyPng = { mediaType: "image/png" as const, data: "iVBORw0KGgo=" };

describe("card recognition setup", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("answers 503 with a clear message when ANTHROPIC_API_KEY is not set", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const err = await recognizeCards(tinyPng).catch((e) => e);
    expect(err).toBeInstanceOf(RecognizeError);
    expect(err.status).toBe(503);
    expect(err.message).toBe(MISSING_KEY_MESSAGE);
  });

  it("rejects anything that is not a base64 image data URL", () => {
    expect(() => parseDataUrl(42)).toThrow(RecognizeError);
    expect(() => parseDataUrl("data:text/plain;base64,aGk=")).toThrow(RecognizeError);
    expect(() => parseDataUrl("data:image/gif;base64,R0lGOD==")).toThrow(/Unsupported image type/);
    expect(parseDataUrl("data:image/png;base64,iVBORw0KGgo=")).toEqual(tinyPng);
  });
});
