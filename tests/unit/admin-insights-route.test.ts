// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, generateTextMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  generateTextMock: vi.fn(),
}));
vi.mock("@/lib/server/guards", () => ({ requireAdmin: requireAdminMock }));
vi.mock("ai", () => ({ gateway: vi.fn(), generateText: generateTextMock }));
vi.mock("@/sanity/lib/client", () => ({ client: { fetch: vi.fn() } }));

import { GET } from "@/app/api/admin/insights/route";

beforeEach(() => {
  requireAdminMock.mockReset();
  generateTextMock.mockReset();
});

describe("GET /api/admin/insights", () => {
  it.each([
    [401, "Unauthorized"],
    [403, "Forbidden"],
  ] as const)("maps guard status %s", async (status, error) => {
    requireAdminMock.mockResolvedValue({ ok: false, status });
    const res = await GET();
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ success: false, error });
    expect(generateTextMock).not.toHaveBeenCalled();
  });
});

describe("GET /api/admin/insights — FREE_MODE", () => {
  it("asks the free chat model instead of Claude", async () => {
    const { client } = await import("@/sanity/lib/client");
    vi.mocked(client.fetch).mockResolvedValue([] as never);
    requireAdminMock.mockResolvedValue({ ok: true });
    generateTextMock.mockResolvedValue({ text: "{}" });
    const saved = {
      free: process.env.FREE_MODE,
      key: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    };
    process.env.FREE_MODE = "true";
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-key";
    try {
      await GET();
      expect(generateTextMock).toHaveBeenCalled();
      const { model } = generateTextMock.mock.calls[0][0];
      const { FREE_CHAT_MODEL_ID } = await import("@/lib/ai/models");
      expect(`google/${model?.modelId}`).toBe(FREE_CHAT_MODEL_ID);
    } finally {
      if (saved.free === undefined) delete process.env.FREE_MODE;
      else process.env.FREE_MODE = saved.free;
      if (saved.key === undefined)
        delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
      else process.env.GOOGLE_GENERATIVE_AI_API_KEY = saved.key;
    }
  });
});
