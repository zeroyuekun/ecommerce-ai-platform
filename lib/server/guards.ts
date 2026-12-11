import "server-only";
import { auth, currentUser } from "@clerk/nextjs/server";

type ClerkUser = NonNullable<Awaited<ReturnType<typeof currentUser>>>;

export async function requireUser(): Promise<{
  userId: string;
  user: ClerkUser;
} | null> {
  const { userId } = await auth();
  if (!userId) return null;
  const user = await currentUser();
  if (!user) return null;
  return { userId, user };
}

/** Session check only — no Clerk Backend API call. Use when the user object is not needed. */
export async function requireUserId(): Promise<string | null> {
  const { userId } = await auth();
  return userId ?? null;
}

type AdminCheck =
  | { ok: true; userId: string }
  | { ok: false; status: 401 | 403 };

export async function requireAdmin(): Promise<AdminCheck> {
  const { userId } = await auth();
  if (!userId) return { ok: false, status: 401 };
  const user = await currentUser();
  if (user?.publicMetadata?.role !== "admin") return { ok: false, status: 403 };
  return { ok: true, userId };
}
