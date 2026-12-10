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
