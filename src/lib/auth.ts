import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "./db";
import { forbidden, toErrorResponse, unauthorized } from "./errors";
import { can, type Permission } from "./permissions";
import { SESSION_COOKIE, verifySession } from "./session";
import type { Role } from "./constants";

export interface Actor {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** Temporary password set by an Admin: the user must choose a new one before using the portal. */
  mustChangePassword: boolean;
}

/** Resolve the signed-in user from the session cookie and re-check they are still active. */
export async function getCurrentUser(): Promise<Actor | null> {
  const store = await cookies();
  const session = await verifySession(store.get(SESSION_COOKIE)?.value);
  if (!session) return null;
  const user = await prisma.user.findUnique({ where: { id: session.sub } });
  if (!user || !user.active) return null;
  return { id: user.id, name: user.name, email: user.email, role: user.role as Role, mustChangePassword: user.mustChangePassword };
}

/** For server components/pages: redirect to login (or show 403) when not allowed. */
export async function requirePageUser(permission?: Permission): Promise<Actor> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/account/password");
  if (permission && !can(user.role, permission)) redirect("/forbidden");
  return user;
}

export function assertCan(user: Actor, permission: Permission) {
  if (!can(user.role, permission)) throw forbidden();
}

/** Endpoints usable while the user still has a temporary password. */
const PASSWORD_FREE = ["/api/account/password", "/api/auth/logout"];

type RouteCtx = { params: Promise<Record<string, string>> };

/**
 * Wrap an API route handler: authenticates, authorises, and converts errors to JSON.
 * Handlers may return a Response or a plain object (serialised as JSON).
 */
export function apiHandler(
  permission: Permission | null,
  handler: (req: NextRequest, user: Actor, params: Record<string, string>) => Promise<unknown>,
) {
  return async (req: NextRequest, ctx: RouteCtx) => {
    try {
      const user = await getCurrentUser();
      if (!user) throw unauthorized();
      if (user.mustChangePassword && !PASSWORD_FREE.includes(req.nextUrl.pathname)) throw forbidden("Please change your temporary password first.");
      if (permission) assertCan(user, permission);
      const params = ctx?.params ? await ctx.params : {};
      const result = await handler(req, user, params);
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true });
    } catch (err) {
      return toErrorResponse(err);
    }
  };
}
