import { beforeEach, describe, expect, it, vi } from "vitest";

const { sanityFetchMock } = vi.hoisted(() => ({ sanityFetchMock: vi.fn() }));
vi.mock("@/sanity/lib/live", () => ({ sanityFetch: sanityFetchMock }));

import { createGetMyOrdersTool } from "@/lib/ai/tools/get-my-orders";

type Execute = (input: { status: string }) => Promise<Record<string, unknown>>;

beforeEach(() => {
  sanityFetchMock.mockReset();
});

describe("getMyOrders tool", () => {
  it("never logs the user id", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    sanityFetchMock.mockResolvedValue({ data: [] });
    const tool = createGetMyOrdersTool("user_secret_123");
    await (tool?.execute as unknown as Execute)({ status: "" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("user_secret_123");
    log.mockRestore();
  });

  it("does not hand raw error text to the model", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    sanityFetchMock.mockRejectedValue(new Error("token sk_live_leak rejected"));
    const tool = createGetMyOrdersTool("user_1");
    const result = await (tool?.execute as unknown as Execute)({ status: "" });
    expect(JSON.stringify(result)).not.toContain("sk_live_leak");
    expect(result.found).toBe(false);
    err.mockRestore();
  });
});
