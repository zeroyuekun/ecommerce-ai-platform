// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  type NewsletterDeps,
  normalizeEmail,
  type Subscriber,
  subscribe,
} from "@/lib/services/newsletter";

describe("normalizeEmail", () => {
  it("lowercases and trims, and turns non-strings into an empty string", () => {
    expect(normalizeEmail("  A@B.Test ")).toBe("a@b.test");
    expect(normalizeEmail(42)).toBe("");
    expect(normalizeEmail(null)).toBe("");
  });
});

function deps(existing: Subscriber | null, over: Partial<NewsletterDeps> = {}) {
  return {
    findByEmail: vi.fn(async () => existing),
    create: vi.fn(async () => {}),
    resubscribe: vi.fn(async () => {}),
    sendWelcome: vi.fn(async () => ({ delivered: true })),
    ...over,
  } satisfies NewsletterDeps;
}

describe("subscribe", () => {
  it("stores a new subscriber and sends the welcome email", async () => {
    const d = deps(null);
    expect(await subscribe(d, "a@b.test")).toEqual({
      status: "subscribed",
      emailSent: true,
    });
    expect(d.create).toHaveBeenCalledWith("a@b.test");
    expect(d.sendWelcome).toHaveBeenCalledWith("a@b.test");
  });

  it("does not re-send to an active subscriber", async () => {
    const d = deps({ id: "n1", unsubscribedAt: null });
    expect(await subscribe(d, "a@b.test")).toEqual({
      status: "already-subscribed",
    });
    expect(d.create).not.toHaveBeenCalled();
    expect(d.sendWelcome).not.toHaveBeenCalled();
  });

  it("re-activates someone who unsubscribed and welcomes them again", async () => {
    const d = deps({ id: "n1", unsubscribedAt: "2026-12-01T00:00:00.000Z" });
    expect(await subscribe(d, "a@b.test")).toEqual({
      status: "subscribed",
      emailSent: true,
    });
    expect(d.resubscribe).toHaveBeenCalledWith("n1");
    expect(d.create).not.toHaveBeenCalled();
  });

  it("keeps the signup when the email cannot be sent", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const d = deps(null, {
      sendWelcome: vi.fn(async () => {
        throw new Error("smtp down");
      }),
    });
    expect(await subscribe(d, "a@b.test")).toEqual({
      status: "subscribed",
      emailSent: false,
    });
    expect(d.create).toHaveBeenCalled();
    error.mockRestore();
  });
});
