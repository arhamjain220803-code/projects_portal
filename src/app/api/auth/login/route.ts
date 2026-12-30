import bcrypt from "bcryptjs";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { toErrorResponse, unauthorized } from "@/lib/errors";
import { SESSION_COOKIE, sessionHours, signSession } from "@/lib/session";
import { loginSchema } from "@/lib/validation";

// Simple in-memory throttle per email (use a shared store such as Redis when scaling out).
const attempts = new Map<string, { count: number; until: number }>();

export async function POST(req: NextRequest) {
  try {
    const { email, password } = loginSchema.parse(await req.json());
    const a = attempts.get(email);
    if (a && a.count >= 5 && a.until > Date.now()) {
      return NextResponse.json({ error: "Too many failed attempts. Try again in a few minutes." }, { status: 429 });
    }
    const user = await prisma.user.findUnique({ where: { email } });
    const ok = user && user.active && (await bcrypt.compare(password, user.passwordHash));
    if (!ok) {
      const cur = attempts.get(email) ?? { count: 0, until: 0 };
      attempts.set(email, { count: cur.count + 1, until: Date.now() + 5 * 60_000 });
      throw unauthorized("Invalid email or password");
    }
    attempts.delete(email);
    const token = await signSession({ sub: user.id, name: user.name, email: user.email, role: user.role });
    await audit(prisma, { userId: user.id, action: "USER_LOGIN", entityType: "USER", entityId: user.id });
    const res = NextResponse.json({ ok: true, user: { name: user.name, role: user.role } });
    res.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: sessionHours() * 3600,
    });
    return res;
  } catch (err) {
    return toErrorResponse(err);
  }
}
