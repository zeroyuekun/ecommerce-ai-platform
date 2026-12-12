import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { gateway, type LanguageModel } from "ai";

/**
 * Model selection for every LLM call in the app.
 *
 * Paid mode (default): Claude through Vercel AI Gateway.
 * Free mode (`FREE_MODE=true`): Gemini through Google's free Generative
 * Language API, bypassing the gateway. Needs `GOOGLE_GENERATIVE_AI_API_KEY`
 * (free at aistudio.google.com).
 *
 * Google's free tier caps requests per day per model, so chat and utility
 * calls use different models to draw on separate quotas. Override either
 * with `FREE_MODE_CHAT_MODEL` / `FREE_MODE_UTILITY_MODEL` when Google
 * retires a model or changes its free tier.
 */
export const PAID_CHAT_MODEL_ID = "anthropic/claude-sonnet-4.5";
export const PAID_UTILITY_MODEL_ID = "anthropic/claude-haiku-4.5";
export const FREE_CHAT_MODEL_ID = "google/gemini-2.5-flash";
export const FREE_UTILITY_MODEL_ID = "google/gemini-2.5-flash-lite";

/** Strict equality on "true", matching `isRagEnabled`. */
export function isFreeMode(): boolean {
  return process.env.FREE_MODE === "true";
}

/** Model for the shopping agent itself. */
export function chatModelId(): string {
  if (!isFreeMode()) return PAID_CHAT_MODEL_ID;
  return process.env.FREE_MODE_CHAT_MODEL || FREE_CHAT_MODEL_ID;
}

/** Model for query understanding, context compaction and synthetic Q&A. */
export function utilityModelId(): string {
  if (!isFreeMode()) return PAID_UTILITY_MODEL_ID;
  return process.env.FREE_MODE_UTILITY_MODEL || FREE_UTILITY_MODEL_ID;
}

/**
 * Resolve a `provider/model` string. `google/...` goes straight to Google
 * with `GOOGLE_GENERATIVE_AI_API_KEY`; everything else goes through
 * Vercel AI Gateway.
 */
export function resolveModel(modelId: string): LanguageModel {
  if (modelId.startsWith("google/")) {
    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "GOOGLE_GENERATIVE_AI_API_KEY required for google/ models. Mint a free key at aistudio.google.com and add it to .env.local.",
      );
    }
    return createGoogleGenerativeAI({ apiKey })(
      modelId.slice("google/".length),
    );
  }
  return gateway(modelId);
}

export function utilityModel(): LanguageModel {
  return resolveModel(utilityModelId());
}
