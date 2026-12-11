import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockIndex, mockFetch, mockDelete } = vi.hoisted(() => ({
  mockIndex: vi.fn(),
  mockFetch: vi.fn(),
  mockDelete: vi.fn(),
}));

vi.mock("@/lib/ai/rag/indexer/index-product", () => ({
  indexProduct: mockIndex,
}));
vi.mock("@/lib/ai/rag/store", () => ({ deleteByProductId: mockDelete }));
vi.mock("@/sanity/lib/client", () => ({ freshClient: { fetch: mockFetch } }));
vi.mock("@upstash/qstash/nextjs", () => ({
  verifySignatureAppRouter: (handler: unknown) => handler,
}));

import { POST } from "@/app/api/jobs/reindex-product/route";

function makeRequest(body: object) {
  return new Request("http://localhost/api/jobs/reindex-product", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

describe("POST /api/jobs/reindex-product", () => {
  beforeEach(() => {
    mockDelete.mockReset().mockResolvedValue(undefined);
    mockIndex
      .mockReset()
      .mockResolvedValue({ productId: "p_001", chunksIndexed: 9 });
    mockFetch.mockReset().mockResolvedValue({
      _id: "p_001",
      name: "X",
      slug: { current: "x" },
      description: "y",
      category: null,
      productType: null,
      material: null,
      color: null,
      dimensions: null,
      price: 100,
      stock: 1,
      assemblyRequired: false,
      isNew: false,
    });
  });

  it("calls indexProduct for the requested productId", async () => {
    const res = await POST(makeRequest({ productId: "p_001" }));
    expect(res.status).toBe(200);
    expect(mockIndex).toHaveBeenCalled();
    expect(mockIndex.mock.calls[0][0].id).toBe("p_001");
  });

  // Guard kept: a missing product is never indexed. Behaviour changed: the
  // old 404 made QStash retry and left the deleted product's chunks behind.
  it("deletes the chunks of a product that no longer exists and acknowledges the job", async () => {
    mockFetch.mockResolvedValueOnce(null);
    const res = await POST(makeRequest({ productId: "missing" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      deleted: true,
      productId: "missing",
    });
    expect(mockDelete).toHaveBeenCalledWith("missing");
    expect(mockIndex).not.toHaveBeenCalled();
  });
});
