// @vitest-environment node
import { describe, expect, it } from "vitest";
import { clientIp, readJsonWithLimit } from "@/lib/server/http";

function streamRequest(
  chunks: string[],
  headers: Record<string, string> = {},
): Request {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return { headers: new Headers(headers), body } as unknown as Request;
}

describe("readJsonWithLimit", () => {
  it("parses a body under the cap", async () => {
    const result = await readJsonWithLimit(streamRequest(['{"a":', "1}"]), 64);
    expect(result).toEqual({ ok: true, value: { a: 1 } });
  });

  it("rejects by declared Content-Length without reading", async () => {
    const result = await readJsonWithLimit(
      streamRequest(["{}"], { "content-length": "9999" }),
      64,
    );
    expect(result).toEqual({ ok: false, status: 413 });
  });

  it("rejects a chunked body past the cap when Content-Length is absent", async () => {
    const result = await readJsonWithLimit(
      streamRequest(['{"a":"', "x".repeat(600), '"}']),
      512,
    );
    expect(result).toEqual({ ok: false, status: 413 });
  });

  it("returns 400 for invalid JSON", async () => {
    expect(await readJsonWithLimit(streamRequest(["{nope"]), 64)).toEqual({
      ok: false,
      status: 400,
    });
  });

  it("returns 400 when there is no body", async () => {
    const request = {
      headers: new Headers(),
      body: null,
    } as unknown as Request;
    expect(await readJsonWithLimit(request, 64)).toEqual({
      ok: false,
      status: 400,
    });
  });
});

describe("clientIp", () => {
  it("uses the first x-forwarded-for entry", () => {
    expect(
      clientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" })),
    ).toBe("1.2.3.4");
  });

  it("falls back to x-real-ip, then unknown", () => {
    expect(clientIp(new Headers({ "x-real-ip": "5.6.7.8" }))).toBe("5.6.7.8");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});
