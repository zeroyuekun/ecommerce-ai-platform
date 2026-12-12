import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateObject: vi.fn(),
}));

vi.mock("ai", async (orig) => {
  const actual = await orig<typeof import("ai")>();
  return { ...actual, generateObject: mocks.generateObject };
});
vi.mock("@/lib/monitoring", () => ({ captureException: vi.fn() }));

import {
  chatModelId,
  FREE_CHAT_MODEL_ID,
  FREE_UTILITY_MODEL_ID,
  isFreeMode,
  PAID_CHAT_MODEL_ID,
  PAID_UTILITY_MODEL_ID,
  resolveModel,
  utilityModelId,
} from "@/lib/ai/models";
import { haikuQaGenerator } from "@/lib/ai/rag/indexer/synthetic-qa";
import { haikuUnderstandingFn } from "@/lib/ai/rag/query/understand";

const ENV_KEYS = [
  "FREE_MODE",
  "FREE_MODE_CHAT_MODEL",
  "FREE_MODE_UTILITY_MODEL",
  "GOOGLE_GENERATIVE_AI_API_KEY",
] as const;

describe("FREE_MODE model selection", () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    mocks.generateObject.mockReset();
  });
  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("is off unless FREE_MODE is exactly 'true'", () => {
    expect(isFreeMode()).toBe(false);
    process.env.FREE_MODE = "1";
    expect(isFreeMode()).toBe(false);
    process.env.FREE_MODE = "true";
    expect(isFreeMode()).toBe(true);
  });

  it("uses the paid Claude models when free mode is off", () => {
    expect(chatModelId()).toBe(PAID_CHAT_MODEL_ID);
    expect(utilityModelId()).toBe(PAID_UTILITY_MODEL_ID);
    expect(PAID_CHAT_MODEL_ID.startsWith("anthropic/")).toBe(true);
  });

  it("uses direct-Google models when free mode is on", () => {
    process.env.FREE_MODE = "true";
    expect(chatModelId()).toBe(FREE_CHAT_MODEL_ID);
    expect(utilityModelId()).toBe(FREE_UTILITY_MODEL_ID);
    expect(chatModelId().startsWith("google/")).toBe(true);
    expect(utilityModelId().startsWith("google/")).toBe(true);
  });

  it("gives chat and utility calls different free models so they draw on separate daily quotas", () => {
    expect(FREE_CHAT_MODEL_ID).not.toBe(FREE_UTILITY_MODEL_ID);
  });

  it("lets env vars swap the free models without a code change", () => {
    process.env.FREE_MODE = "true";
    process.env.FREE_MODE_CHAT_MODEL = "google/gemini-x";
    process.env.FREE_MODE_UTILITY_MODEL = "google/gemini-y";
    expect(chatModelId()).toBe("google/gemini-x");
    expect(utilityModelId()).toBe("google/gemini-y");
  });

  it("refuses a google/ model without an API key", () => {
    expect(() => resolveModel("google/gemini-2.5-flash")).toThrow(
      /GOOGLE_GENERATIVE_AI_API_KEY/,
    );
  });

  it("query understanding calls the free utility model in free mode", async () => {
    process.env.FREE_MODE = "true";
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-key";
    mocks.generateObject.mockResolvedValue({
      object: { rewritten: "oak table", filters: {}, hyde: null },
    });
    await haikuUnderstandingFn({ query: "oak table", history: [] });
    const { model } = mocks.generateObject.mock.calls[0][0];
    expect(`google/${model.modelId}`).toBe(FREE_UTILITY_MODEL_ID);
  });

  it("synthetic Q&A calls the free utility model in free mode", async () => {
    process.env.FREE_MODE = "true";
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-key";
    mocks.generateObject.mockResolvedValue({ object: [] });
    await haikuQaGenerator({
      product: { name: "Oak Table", description: "A table." },
      count: 1,
    } as Parameters<typeof haikuQaGenerator>[0]);
    const { model } = mocks.generateObject.mock.calls[0][0];
    expect(`google/${model.modelId}`).toBe(FREE_UTILITY_MODEL_ID);
  });
});
