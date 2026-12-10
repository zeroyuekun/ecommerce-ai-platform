// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock, currentUserMock } = vi.hoisted(() => ({
  authMock: vi.fn(),
  currentUserMock: vi.fn(),
}));
vi.mock("@clerk/nextjs/server", () => ({
  auth: authMock,
  currentUser: currentUserMock,
}));

import { requireAdmin, requireUser } from "@/lib/server/guards";

beforeEach(() => {
  authMock.mockReset();
  currentUserMock.mockReset();
});

describe("requireUser", () => {
  it("returns null when signed out", async () => {
    authMock.mockResolvedValue({ userId: null });
    expect(await requireUser()).toBeNull();
    expect(currentUserMock).not.toHaveBeenCalled();
  });

  it("returns the user id and user when signed in", async () => {
    const user = { id: "user_1" };
    authMock.mockResolvedValue({ userId: "user_1" });
    currentUserMock.mockResolvedValue(user);
    expect(await requireUser()).toEqual({ userId: "user_1", user });
  });
});

describe("requireAdmin", () => {
  it("is 401 when signed out", async () => {
    authMock.mockResolvedValue({ userId: null });
    expect(await requireAdmin()).toEqual({ ok: false, status: 401 });
  });

  it("is 403 for a signed-in non-admin", async () => {
    authMock.mockResolvedValue({ userId: "user_1" });
    currentUserMock.mockResolvedValue({ publicMetadata: { role: "customer" } });
    expect(await requireAdmin()).toEqual({ ok: false, status: 403 });
  });

  it("passes an admin", async () => {
    authMock.mockResolvedValue({ userId: "user_1" });
    currentUserMock.mockResolvedValue({ publicMetadata: { role: "admin" } });
    expect(await requireAdmin()).toEqual({ ok: true, userId: "user_1" });
  });
});
